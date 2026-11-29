# What LitefinU adds to the web app build in mk/webapp: the boot sound's WAV reader, nn_olv
# as a launch import, and a code area budget that counts vod, the transport stream and Matroska
# demuxers for Jellyfin's direct play of .ts and .mkv files, which are about 0.05 MiB each.
target_sources(${APP_NAME} PRIVATE "${MEDIA}/audio/Wav.cpp")
# nn_olv.rpl as a launch import, so the Share to Miiverse post screen reaches the revival.
include("${ENGINE_DIR}/olv-import/olv-import.cmake")
biscotti_olv_import(${APP_NAME})

# The linked size rounded up, plus 1.0 MiB, then 1.0 less for the OpenSSL and SQLite cuts and JSC's
# cold directories at -Os, which ffmpeg_set gives back when they are off. The regexp JIT takes about
# 0.15 MiB of it, the baseline JIT, in a JSC_JIT=1 build, about 1.4 more, and the DFG, in a JSC_DFG=1
# build, about 3.2 more again. The app builds with the DFG, so CODEAREA_DFG_BUDGET_MIB is the one that
# counts: the JSC_JIT=1 linked size plus the 3.2, plus 0.9. Raising it past 58 needs a look at what
# grew.
set(CODEAREA_TYPE web)
set(CODEAREA_BUDGET_MIB 51.2)
set(CODEAREA_JIT_BUDGET_MIB 52.2)
set(CODEAREA_DFG_BUDGET_MIB 55.5)

# The Menu icon and the boot screens are branding/'s pictures, which make_branding.py builds from
# assets/.
set(APP_ICON "${APP_DIR}/branding/icon.png")
set(APP_TVSPLASH "${APP_DIR}/branding/boot-tv.png")
set(APP_DRCSPLASH "${APP_DIR}/branding/boot-drc.png")
