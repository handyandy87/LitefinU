"""Checks that Litefin's built web app carries LitefinU's own images and that the branding pictures
are what the generator makes.

    python3 check-content.py [<dist/modern>]

Of the five files in ../assets/, the web build copies icon.png into the app's content as
assets/icon.png. The other four stay in the source folder, and a build that packs one is reported,
since its pixels are then compared too. The three pictures made from the banner (litefinu-lockup.png,
icon-130.png, icon-80.png) have to be in the content and ours. Pixels are compared decoded, not as file bytes.
"""
import os
import subprocess
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "..", "assets")
FIVE = ["icon.png", "icon_oblong.png", "splash.png", "banner-dark.png", "tile_1920x1080.png"]
PACKED = ["icon.png"]
DRAWN = ["litefinu-lockup.png", "icon-130.png", "icon-80.png"]


def pixels(path):
    return Image.open(path).convert("RGBA").tobytes()


def main():
    dist = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "web", "src", "dist", "modern")
    bad = 0
    for name in FIVE:
        packed = os.path.join(dist, "assets", name)
        if not os.path.exists(packed):
            print(f"{name}: not in the content" + ("" if name not in PACKED else " (EXPECTED)"))
            bad += name in PACKED
        elif pixels(packed) != pixels(os.path.join(ASSETS, name)):
            print(f"{name}: in the content but not ours")
            bad += 1
        else:
            print(f"{name}: in the content, ours")
    for name in DRAWN:
        packed = os.path.join(dist, "assets", name)
        if not os.path.exists(packed):
            print(f"{name}: not in the content (EXPECTED)")
            bad += 1
        elif pixels(packed) != pixels(os.path.join(ASSETS, name)):
            print(f"{name}: in the content but not ours")
            bad += 1
        else:
            print(f"{name}: in the content, ours")
    bad += subprocess.call([sys.executable, os.path.join(HERE, "make_branding.py"), "--check"])
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
