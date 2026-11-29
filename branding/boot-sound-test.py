"""Checks boot.wav: 48 kHz 16-bit stereo PCM, exactly 5.000 s, the first and last samples zero, no
clipped samples, a fade over the last 1.25 s whose 250 ms peaks never rise, and a peak and loudness
that are printed. With numpy, it also runs the fade on noise to see that the first 3.75 s come out
untouched and the last sample is 0.

    python3 boot-sound-test.py [<wav>] [--source <mp3>] [--print]

--source converts the mp3 again, with afconvert and numpy, and checks that boot.wav is that
conversion: the first 3.75 s equal the untouched cut and the rest is the fade of it. Without it
the file is checked on its own, so CI needs no mp3.
"""
import importlib.util
import math
import os
import struct
import sys
import wave

HERE = os.path.dirname(os.path.abspath(__file__))
SR = 48000
FRAMES = 240000
FADE_FRAMES = 60000
PEAK_MAX_DB = -3.0
WINDOW = 12000

SHELF = ((1.53512485958697, -2.69169618940638, 1.19839281085285), (-1.69065929318241, 0.73248077421585))
HIGH_PASS = ((1.0, -2.0, 1.0), (-1.99004745483398, 0.99007225036621))


def biquad(x, coeffs):
    (b0, b1, b2), (a1, a2) = coeffs
    y = [0.0] * len(x)
    x1 = x2 = y1 = y2 = 0.0
    for i, v in enumerate(x):
        out = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1, y2, y1 = x1, v, y1, out
        y[i] = out
    return y


def loudness(channels):
    weighted = [biquad(biquad(c, SHELF), HIGH_PASS) for c in channels]
    block, step = int(0.4 * SR), int(0.1 * SR)
    sums = []
    for w in weighted:
        prefix = [0.0]
        for v in w:
            prefix.append(prefix[-1] + v * v)
        sums.append(prefix)
    powers = [sum((p[i + block] - p[i]) / block for p in sums) for i in range(0, len(weighted[0]) - block + 1, step)]

    def lufs(p):
        return -0.691 + 10 * math.log10(p) if p > 0 else -math.inf

    kept = [p for p in powers if lufs(p) > -70]
    if not kept:
        return -math.inf
    gate = lufs(sum(kept) / len(kept)) - 10
    kept = [p for p in kept if lufs(p) > gate]
    return lufs(sum(kept) / len(kept))


def read(path):
    with wave.open(path, "rb") as w:
        shape = (w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getcomptype())
        frames = w.getnframes()
        raw = w.readframes(frames)
    return shape, frames, raw


def load_converter():
    spec = importlib.util.spec_from_file_location("convert_boot_sound", os.path.join(HERE, "convert-boot-sound.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def envelope_never_rises(samples):
    """The peak of each 250 ms window of both channels, over the samples given. The music moves under
    the fade, so a finer window can rise a little while the ramp is still shallow."""
    peaks = []
    for start in range(0, len(samples) // 2 - WINDOW + 1, WINDOW):
        window = samples[start * 2:(start + WINDOW) * 2]
        peaks.append(max(max(window), -min(window)))
    return all(b <= a for a, b in zip(peaks, peaks[1:])), peaks


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    source = None
    if "--source" in sys.argv:
        source = sys.argv[sys.argv.index("--source") + 1]
        args = [a for a in args if a != source]
    path = args[0] if args else os.path.join(HERE, "boot.wav")
    shape, frames, raw = read(path)
    checks = [
        (shape == (2, 2, SR, "NONE"), "48 kHz, 16-bit, stereo PCM: %s" % (shape,)),
        (frames == FRAMES, "%d frames (%.3f s), %d wanted" % (frames, frames / SR, FRAMES)),
    ]
    if shape == (2, 2, SR, "NONE") and frames == FRAMES:
        samples = struct.unpack("<%dh" % (frames * 2), raw)
        left, right = samples[0::2], samples[1::2]
        peak = max(max(samples), -min(samples))
        peak_db = 20 * math.log10(peak / 32768) if peak else -math.inf
        clipped = sum(1 for s in samples if s >= 32767 or s <= -32767)
        heard = loudness([[s / 32768 for s in left], [s / 32768 for s in right]])
        print("peak %.2f dBFS, %.2f LUFS" % (peak_db, heard))
        if "--print" in sys.argv:
            return 0
        fade = samples[(frames - FADE_FRAMES) * 2:]
        end_peak = max(max(samples[-960:]), -min(samples[-960:]))
        rises_ok, peaks = envelope_never_rises(fade)
        checks += [
            ((left[0], right[0], left[-1], right[-1]) == (0, 0, 0, 0), "first and last samples %s, all zero" % ((left[0], right[0], left[-1], right[-1]),)),
            (clipped == 0, "%d clipped samples" % clipped),
            (peak_db <= PEAK_MAX_DB, "peak %.2f dBFS, at most %.1f" % (peak_db, PEAK_MAX_DB)),
            (rises_ok, "the envelope over the last 1.25 s never rises in 250 ms windows (%d of them)" % len(peaks)),
            (end_peak * 100 < peaks[0], "the last 10 ms peak at %d against %d in the fade's first 250 ms" % (end_peak, peaks[0])),
            (max(samples[:2 * SR]) > 0, "the sound has begun by 2 s"),
        ]
        try:
            import numpy as np
        except ImportError:
            print("  skip  no numpy, so no fade check on noise")
        else:
            converter = load_converter()
            noise = np.random.default_rng(1).uniform(-0.5, 0.5, (FRAMES, 2))
            faded = converter.fade_out(noise)
            keep = FRAMES - FADE_FRAMES
            checks += [
                (np.array_equal(faded[:keep], noise[:keep]), "the fade leaves the first 3.75 s of noise untouched"),
                (not faded[-1].any(), "the fade's last sample is zero"),
                (bool(np.all(faded[keep:] ** 2 <= noise[keep:] ** 2 + 1e-12)), "the fade never makes a sample louder"),
            ]
            if source:
                cut = converter.cut(converter.decode(source))
                again = converter.to_pcm(converter.fade_out(cut), converter.GAIN_DB)
                shipped = np.frombuffer(raw, "<i2").reshape(-1, 2)
                plain = converter.to_pcm(cut, converter.GAIN_DB)
                checks += [
                    (np.array_equal(shipped[:keep], plain[:keep]), "the first 3.75 s equal the untouched cut of the source track"),
                    (np.array_equal(shipped, again), "boot.wav is the conversion of the source track"),
                ]
    failures = 0
    for ok, what in checks:
        print("%s %s" % ("  ok  " if ok else "  FAIL", what))
        failures += not ok
    print("boot-sound-test: %s" % ("FAILED" if failures else "passed"))
    return 1 if failures else 0


sys.exit(main())
