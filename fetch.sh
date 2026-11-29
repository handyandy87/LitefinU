#!/bin/sh
# Gets Litefin's source at the commit below into web/src and builds its modern web app there, into
# web/src/dist/modern, which CMakeLists.txt packs into the app's content as it is. Needs git, and
# Node 22 with npm. Nothing it gets or builds is tracked: web/ is in the ignore file.
#
#   sh fetch.sh
#
# A second run with the same commit and a finished build does nothing.
# sh fetch.sh --check only says whether the build is current (exit 0) or stale or missing (exit 1).

set -eu

repo=https://github.com/MoazSalem/litefin
# Branch development, package version 1.9.20.
commit=b281d8868f9230a7388d27d78118533fb51874a0

here=$(cd "$(dirname "$0")" && pwd)
src="$here/web/src"
stamp="$here/web/built-from"
# The app's changes to Litefin's source, every patches/*.patch in name order, applied after the
# checkout. The stamp holds the commit and the checksums of the patches and of the images in
# assets/, so a changed patch or image builds again.
built="$commit $(cat "$here"/patches/*.patch | cksum | cut -d' ' -f1) $(cat "$here"/assets/*.png | cksum | cut -d' ' -f1)"

if [ "${1:-}" = --check ]; then
    [ -f "$src/dist/modern/index.html" ] && [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$built" ] && exit 0
    echo "fetch: dist/modern is missing or was built before the current patches, assets or commit; run sh fetch.sh" >&2
    exit 1
fi

if [ -f "$stamp" ] && [ "$(cat "$stamp")" = "$built" ] && [ -f "$src/dist/modern/index.html" ]; then
    echo "fetch: dist/modern is already built from $commit with the app's patches"
    exit 0
fi
rm -f "$stamp"

command -v git >/dev/null || { echo "fetch: no git" >&2; exit 1; }
command -v npm >/dev/null || { echo "fetch: no npm, so no web app; the build packs the placeholder page" >&2; exit 1; }
echo "fetch: node $(node --version), npm $(npm --version)"

# Only the one commit, fetched by its hash, so a moved branch or tag can't change what gets built.
if [ ! -d "$src/.git" ]; then
    mkdir -p "$src"
    git -C "$src" init -q
    git -C "$src" remote add origin "$repo"
fi
git -C "$src" fetch -q --depth 1 origin "$commit"
git -C "$src" -c advice.detachedHead=false checkout -q --force FETCH_HEAD
got=$(git -C "$src" rev-parse HEAD)
if [ "$got" != "$commit" ]; then
    echo "fetch: got $got, expected $commit" >&2
    exit 1
fi
# Anything left over from an earlier run goes, untracked files included, and then the app's patches go on.
git -C "$src" reset -q --hard "$commit"
git -C "$src" clean -q -d -f -x -e node_modules
for patch in "$here"/patches/*.patch; do
    git -C "$src" apply "$patch"
done
# The app's own icon, splash, banner and tiles go over Litefin's files of the same names in its
# assets/, so everything the build copies or derives from them carries ours. That takes in
# icon-80.png and icon-130.png, which the pages draw. The litefinu-* pictures have no Litefin file
# to replace: src/assets/ is the folder webpack copies whole into the build's assets/.
cp "$here"/assets/*.png "$src/assets/"
cp "$here"/assets/litefinu-*.png "$src/src/assets/"

# npm ci installs what package-lock.json pins, and its postinstall applies the patches Litefin
# carries for core-js and libjass.
(cd "$src" && npm ci --no-audit --no-fund && npm run build:modern)
[ -f "$src/dist/modern/index.html" ] || { echo "fetch: the build left no dist/modern/index.html" >&2; exit 1; }
echo "$built" >"$stamp"
echo "fetch: built $src/dist/modern from $commit"
