"""Makes boot.wav from the source track: 48 kHz, stereo, 16-bit PCM, exactly 5.000 s.

    python3 convert-boot-sound.py <source.mp3> [--out FILE] [--gain-db DB] [--lufs TARGET]

The mp3 is not in the repository. The one the conversion was made from:

    size    1920940 bytes
    sha256  756466c04be66b2af0ff606a964d67d46645136f78c067abfdc57028b2b3c193

afconvert (macOS) decodes and resamples it to 48 kHz, since there's no pure python mp3 decoder
here. numpy does the rest: the first 5 s are kept, the first 3.75 s untouched, and the last 1.25 s
are multiplied by a half-cosine ramp that starts at 1 and reaches exactly 0 on the last sample. The
track starts from digital silence, so the first sample is 0 as it comes. The level is the track's
own: GAIN_DB is 0, and --gain-db or --lufs (which measures BS.1770 loudness and picks the gain)
only make other renders to compare. It stops if the result would clip.
"""
import argparse
import hashlib
import math
import os
import subprocess
import sys
import tempfile
import wave

import numpy as np

SR = 48000
LENGTH = 5.0
FADE = 1.25
GAIN_DB = 0.0
KNOWN_SHA256 = "756466c04be66b2af0ff606a964d67d46645136f78c067abfdc57028b2b3c193"

# K-weighting at 48 kHz: the head shelf, then the high pass.
SHELF = ((1.53512485958697, -2.69169618940638, 1.19839281085285), (-1.69065929318241, 0.73248077421585))
HIGH_PASS = ((1.0, -2.0, 1.0), (-1.99004745483398, 0.99007225036621))


def decode(mp3):
    """The track as 48 kHz stereo floats, shape (frames, 2)."""
    with tempfile.TemporaryDirectory() as tmp:
        decoded = os.path.join(tmp, "decoded.wav")
        subprocess.run(["afconvert", "-f", "WAVE", "-d", "LEI16@%d" % SR, "-c", "2", mp3, decoded], check=True)
        with wave.open(decoded, "rb") as w:
            assert (w.getnchannels(), w.getsampwidth(), w.getframerate()) == (2, 2, SR)
            pcm = np.frombuffer(w.readframes(w.getnframes()), "<i2").reshape(-1, 2)
    return pcm / 32768.0


def cut(x):
    """The first LENGTH seconds, untouched."""
    total = int(round(SR * LENGTH))
    if len(x) < total:
        sys.exit("the track is only %.3f s" % (len(x) / SR))
    return x[:total].copy()


def fade_out(x):
    """x with its last FADE seconds multiplied by a half-cosine ramp from 1 down to exactly 0."""
    y = x.copy()
    n = int(round(SR * FADE))
    ramp = 0.5 * (1 + np.cos(np.pi * np.arange(n) / (n - 1)))
    ramp[-1] = 0.0
    y[-n:] *= ramp[:, None]
    return y


def to_pcm(x, gain_db):
    """16-bit samples, or an exit if they would clip."""
    data = np.round(x * 10 ** (gain_db / 20) * 32768)
    if np.max(np.abs(data)) > 32767:
        sys.exit("clips at %+.2f dB" % gain_db)
    return data.astype("<i2")


def biquad(x, coeffs):
    (b0, b1, b2), (a1, a2) = coeffs
    y = np.zeros(len(x))
    x1 = x2 = y1 = y2 = 0.0
    for i, v in enumerate(x):
        out = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
        x2, x1, y2, y1 = x1, v, y1, out
        y[i] = out
    return y


def loudness(x):
    """BS.1770 integrated loudness of (frames, 2) floats, in LUFS."""
    weighted = [biquad(biquad(x[:, c], SHELF), HIGH_PASS) for c in range(2)]
    block, step = int(0.4 * SR), int(0.1 * SR)
    sums = [np.concatenate(([0.0], np.cumsum(w * w))) for w in weighted]
    powers = np.array([sum((s[i + block] - s[i]) / block for s in sums) for i in range(0, len(x) - block + 1, step)])

    def lufs(p):
        return -0.691 + 10 * np.log10(p)

    kept = powers[lufs(np.maximum(powers, 1e-30)) > -70]
    if not len(kept):
        return -math.inf
    gate = lufs(kept.mean()) - 10
    kept = kept[lufs(kept) > gate]
    return float(lufs(kept.mean()))


def write(path, data):
    with wave.open(path, "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(data.tobytes())


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mp3")
    parser.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "boot.wav"))
    parser.add_argument("--gain-db", type=float, default=GAIN_DB)
    parser.add_argument("--lufs", type=float, help="pick the gain that makes the render this loud, in place of --gain-db")
    args = parser.parse_args()
    with open(args.mp3, "rb") as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    if digest != KNOWN_SHA256:
        print("warning: sha256 %s is not the file the header names" % digest, file=sys.stderr)
    x = fade_out(cut(decode(args.mp3)))
    gain = args.gain_db
    if args.lufs is not None:
        gain = args.lufs - loudness(x)
    data = to_pcm(x, gain)
    if data[0].any() or data[-1].any():
        sys.exit("an end sample isn't zero: %s %s" % (data[0], data[-1]))
    write(args.out, data)
    peak = np.max(np.abs(data)) / 32768
    heard = loudness(data / 32768.0)
    print("%s: %.3f s, gain %+.2f dB, peak %.2f dBFS, %.2f LUFS" % (args.out, len(data) / SR, gain, 20 * math.log10(peak), heard))


if __name__ == "__main__":
    main()
