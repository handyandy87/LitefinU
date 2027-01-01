# LitefinU on the Biscotti engine in BISCOTTI, fetched once with its own make fetch. The build rules
# are the web app template's, in $(WIIU)/mk/webapp.mk, with app.cmake and content.cmake here:
#   make        Litefin's web app, the engine with the baseline JIT and the DFG in, then LitefinU.wuhb
#   make web    Litefin's web app alone, with fetch.sh, at the commit it pins
#   make app    the wuhb alone, against the engine and whatever web app is there; without one it
#               packs the placeholder page
#   make JSC_DFG=0 JSC_JIT=1  the baseline JIT only, in build-jit/
#   make JSC_DFG=0  neither JIT, in build-nojit/
#   make touch-test   the touches through the gesture layer on the Mac, with no engine or toolchain
#   make trailer-test the trailer resolver against recorded answer shapes, with no network
#   make reload-test  which page loads the app makes again with the overrides
#   make syntax / page-check  see webapp.mk

TARGET	:=	LitefinU
TITLE	:=	LitefinU
AUTHOR	:=	handyandy87
# vod, for Jellyfin's direct play of .ts and .mkv files, from the engine's deps/ffmpeg-sets.txt.
FFMPEG_SET	:=	vod

# The engine release the app builds against. A published copy of the app carries it as a git
# submodule in biscotti/ at this tag.
BISCOTTI_URL	:=	https://github.com/handyandy87/Biscotti.git
BISCOTTI_TAG	:=	v0.2.4

# What the build and the tests read past the fixed set, so a published copy builds the same app.
EXPORT_FILES	:=	docs DESIGN.md fetch.sh syntax.sh render-screens.mjs assets branding overrides patches placeholder test

# WIIU is the folder that holds mk/, and BISCOTTI the engine's.
TOPDIR	?=	$(CURDIR)
WIIU	:=	$(TOPDIR)
BISCOTTI	:=	$(TOPDIR)/biscotti

.PHONY: all web touch-test trailer-test reload-test syntax

all: web

# The tests need no toolchain, so they run where DEVKITPRO isn't set.
ifneq ($(filter-out touch-test trailer-test reload-test serve-test label-test syntax,$(or $(MAKECMDGOALS),all)),)
include $(WIIU)/mk/webapp.mk
endif

web:
	sh fetch.sh

# The GamePad's touches through the gesture layer on the Mac, against a stand-in for the View.
touch-test:
	mkdir -p build
	c++ -std=c++17 -O1 -Wall -Wextra -Isrc -I$(BISCOTTI)/present -I$(BISCOTTI)/port/Source/WebKitLegacy/wiiu -o build/touch-test test/touch-test.cpp
	build/touch-test

# The dev server's answers to a good query and to bad numbers.
serve-test:
	python3 test/serve-test.py

# The More menu's label for a moved action, from the patch's own code.
label-test:
	node test/more-label-test.mjs

# The trailer resolver's walk, ladder, stepping and refresh against test/trailer's answers.
trailer-test:
	mkdir -p build
	c++ -std=c++17 -O1 -Wall -Wextra -Isrc -I$(BISCOTTI)/present -DFIXTURES='"test/trailer"' -o build/trailer-test test/trailer-test.cpp src/Trailer.cpp src/Json.cpp
	build/trailer-test

# The page's own loads against the app's, for the start page made again with the overrides.
reload-test:
	mkdir -p build
	c++ -std=c++17 -O1 -Wall -Wextra -Isrc -o build/own-loads-test test/own-loads-test.cpp
	build/own-loads-test

# The console's half, checked without linking it: each source against wut and devkitPPC. Nothing runs.
syntax:
	BISCOTTI=$(BISCOTTI) sh syntax.sh
