"""Build LitefinU's Wii U Menu icon and boot images from its own artwork in ../assets/.

  - icon.png: ../assets/icon.png at 128x128, the size the Wii U Menu takes.
  - boot-tv.png and boot-drc.png: ../assets/splash.png at the fixed 1280x720 and 854x480 a
    title's meta carries. All three are 16:9, so each is the whole picture resized, with no crop
    and no padding. The console scales the TV one up for a 1080p picture.

Every source is flattened onto black first, so no partly clear edge gets resampled.

The pictures the web app draws come from ../assets/banner-dark.png, which is a horizontal mark and
wordmark on a clear background. They are crops and resizes of its pixels, kept clear:

  - litefinu-lockup.png: the whole mark and wordmark, cropped to the painted pixels, at 880 px wide.
    The sign-in screen's left panel draws it.
  - ../overrides/card-lockup.png: the same at 96 px high, twice what the Miiverse share card draws.
    The overrides carry it inline as a data URI, so it's kept small, and it stays out of assets/,
    which fetch.sh copies into the web build.
  - icon-130.png and icon-80.png: the mark alone, the square at the left of the banner. The sidebar
    header, the favicon and the touch icon draw them, under the names Litefin's pages use.

    python3 make_branding.py          rewrites the pictures
    python3 make_branding.py --check  exits 1 if a committed picture differs from what the
                                      sources make (decoded pixels, not file bytes)
"""
import os
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "assets")

BLACK = (0, 0, 0, 255)

PICTURES = {
    "icon.png": ("icon.png", (128, 128)),
    "boot-tv.png": ("splash.png", (1280, 720)),
    "boot-drc.png": ("splash.png", (854, 480)),
}


# path from ../assets/ -> (crop, size). The crop is "lockup" (the painted box of the banner) or
# "mark" (the square at the left of that box).
DERIVED = {
    "litefinu-lockup.png": ("lockup", (880, 245)),
    "../overrides/card-lockup.png": ("lockup", (345, 96)),
    "icon-130.png": ("mark", (130, 130)),
    "icon-80.png": ("mark", (80, 80)),
}


def make_derived(crop, size):
    art = Image.open(os.path.join(ASSETS, "banner-dark.png")).convert("RGBA")
    left, top, right, bottom = art.getchannel("A").point(lambda a: 255 if a > 8 else 0).getbbox()
    if crop == "mark":
        right = left + (bottom - top)
    return art.crop((left, top, right, bottom)).resize(size, Image.LANCZOS)


def make(source, size):
    art = Image.open(os.path.join(ASSETS, source)).convert("RGBA")
    flat = Image.new("RGBA", art.size, BLACK)
    flat.alpha_composite(art)
    return flat.convert("RGB").resize(size, Image.LANCZOS)


def main():
    check = "--check" in sys.argv[1:]
    bad = 0
    for name, (source, size) in PICTURES.items():
        made = make(source, size)
        path = os.path.join(HERE, name)
        if check:
            have = Image.open(path).convert("RGB") if os.path.exists(path) else None
            if have is None or have.size != made.size or have.tobytes() != made.tobytes():
                print(f"{name} differs from what {source} makes")
                bad += 1
            else:
                print(f"{name} ok")
        else:
            made.save(path, optimize=True)
    for name, (crop, size) in DERIVED.items():
        made = make_derived(crop, size)
        path = os.path.join(ASSETS, name)
        if check:
            have = Image.open(path).convert("RGBA") if os.path.exists(path) else None
            if have is None or have.size != made.size or have.tobytes() != made.tobytes():
                print(f"{name} differs from what banner-dark.png makes")
                bad += 1
            else:
                print(f"{name} ok")
        else:
            made.save(path, optimize=True, compress_level=9)
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
