# LitefinU's /vol/content on top of what the web app build packs: Litefin's built web app in
# litefinu/ with its license, and our overrides in overrides/, or the placeholder page in litefinu/
# when there's no build of it. make app REQUIRE_WEB=1, which a release runs, fails there instead.
set(WEB_DIR "${APP_DIR}/web/src/dist/modern" CACHE PATH "Litefin's built modern web app, from fetch.sh")
set(WEB_LICENSE "${APP_DIR}/web/src/LICENSE" CACHE FILEPATH "Litefin's license file, from fetch.sh")
# Litefin's files go in as fetch.sh built them, each its own file, none changed.
if(EXISTS "${WEB_DIR}/index.html" AND EXISTS "${WEB_LICENSE}")
    file(COPY "${WEB_DIR}/" DESTINATION "${CONTENT_DIR}/${APP_FOLDER}")
    configure_file("${WEB_LICENSE}" "${CONTENT_DIR}/${APP_FOLDER}/LICENSE" COPYONLY)
    # Ours, in a folder of their own: the app puts them in front of Litefin's scripts when it loads
    # the page, and Litefin's files stay as built.
    # The script goes in with the share card's lockup inlined, the way serve.py serves it.
    file(MAKE_DIRECTORY "${CONTENT_DIR}/overrides")
    execute_process(
        COMMAND "${Python3_EXECUTABLE}" "${APP_DIR}/overrides/serve.py" --write-overrides "${CONTENT_DIR}/overrides/wiiu-overrides.js"
        RESULT_VARIABLE overrides_result)
    if(NOT overrides_result EQUAL 0)
        message(FATAL_ERROR "LitefinU: serve.py --write-overrides failed (${overrides_result})")
    endif()
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
        "${APP_DIR}/overrides/wiiu-overrides.js" "${APP_DIR}/overrides/card-lockup.png" "${APP_DIR}/overrides/serve.py")
    configure_file("${APP_DIR}/overrides/wiiu-layout.css" "${CONTENT_DIR}/overrides/wiiu-layout.css" COPYONLY)
    message(STATUS "LitefinU: the web app from ${WEB_DIR}")
elseif(DEFINED ENV{REQUIRE_WEB})
    message(FATAL_ERROR "LitefinU: no web app at ${WEB_DIR} or no license at ${WEB_LICENSE}, and REQUIRE_WEB is set. Run make web on a clean checkout.")
else()
    configure_file("${APP_DIR}/placeholder/index.html" "${CONTENT_DIR}/${APP_FOLDER}/index.html" COPYONLY)
    message(STATUS "LitefinU: no web app at ${WEB_DIR}, so the placeholder page. Run fetch.sh for it.")
endif()
# A new fetch.sh build configures again.
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${APP_DIR}/placeholder/index.html")
if(EXISTS "${APP_DIR}/web/built-from")
    set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS "${APP_DIR}/web/built-from")
endif()
configure_file("${APP_DIR}/branding/boot.wav" "${CONTENT_DIR}/boot.wav" COPYONLY)
configure_file("${APP_DIR}/assets/litefinu-lockup.png" "${CONTENT_DIR}/screensaver.png" COPYONLY)
