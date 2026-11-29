// LitefinU, a Wii U app that runs Litefin, the Jellyfin client for TVs, on the Biscotti engine.
// Biscotti::App runs ProcUI's loop on the main thread, which puts a frame up on both screens every
// vsync, and EngineThread.cpp's thread does everything else.

#include "AppInfo.h"
#include "AppRemotes.h"
#include "BootImage.h"
#include "BootSound.h"
#include "BiscottiApp.h"
#include "BiscottiLog.h"
#include "EngineThread.h"
#include "GamePadInput.h"
#include "Heartbeat.h"
#include "IdleScreen.h"
#include "Screen.h"
#include "StartNotice.h"
#include "StoragePaths.h"
#include "audio/Output.h"

#include <coreinit/time.h>

#include <cstdlib>
#include <memory>
#include <wiiucompat.h>

int main(int, char**)
{
    Biscotti::App* loop = nullptr;
    std::unique_ptr<Present::Screen> screen;
    // The screensaver, with the lockup. It outlives the engine thread, which reads it.
    std::unique_ptr<Present::IdleScreen> idle;
    // The GamePad, read here at every frame so no press is lost while the engine thread is busy,
    // with the keyboard getting each sample first while it's up. It outlives the engine thread.
    std::unique_ptr<Present::GamePadInput> input;
    // The Wii Remotes and Pro Controllers, after the GamePad, which owns the sensor bar. The engine
    // thread finds them through AppRemotes::shared(), so they outlive it.
    std::unique_ptr<Present::AppRemotes> remotes;
    std::unique_ptr<App::EngineThread> engine;
    Present::Heartbeat::Pulse mainPulse;
    bool videoSourceSet = false;
    OSTime countsLogged = 0;

    Biscotti::AppHooks hooks;
    hooks.start = [&] {
        Biscotti::Log::info("%s %s starting", APP_NAME, App::kAppVersion);
        App::readEnvironment();
        // A fault on any thread writes its registers and stack to log.txt, and a main or engine loop
        // that stops gets a record there from the heartbeat's threads.
        wiiu_crash_context_start();
        Present::Heartbeat::startStallOnly();
        // The free space count can take seconds on a big card and holds up the card meanwhile, so it
        // only runs with LOG_SD_SPACE=1, from the SD card writer 60 s after the start. The call takes
        // no context: a call still waiting at the stop is dropped without running.
        if (Biscotti::freeSpaceLineAsked(getenv("LOG_SD_SPACE"))) {
            wiiu_writer_call_after("storage line", WIIU_SD_SPACE_DELAY_MS, [](void*) {
                if (wiiu_writer_stopping())
                    return;
                if (auto paths = Biscotti::storagePaths(APP_FOLDER))
                    Biscotti::Log::info("%s", Biscotti::describe(*paths, Biscotti::freeSpace(paths->appDirectory)).c_str());
            }, nullptr);
        }

        // The page fills the TV. The GamePad shows the same picture, fitted to its 854x480, unless
        // LITEFINU_GAMEPAD=off leaves it dark.
        bool mirror = App::gamePadMirrors();
        Present::Layout tv { Present::kWholeScreen, false };
        Present::Layout gamePad { mirror ? Present::kWholeScreen : Present::Rect { }, false };
        screen = std::make_unique<Present::Screen>(tv, gamePad);
        if (!screen->start()) {
            Biscotti::Log::error("no screen: %s", screen->error());
            return false;
        }
        // The wuhb's boot pictures as the first frame, before anything else starts.
        Present::showBootPictures(*screen);
        Biscotti::Log::info("TV %dx%d through GX2, GamePad %s", screen->pageWidth(), screen->pageHeight(),
            mirror ? "mirrors it, LITEFINU_GAMEPAD=off to leave it dark" : "dark, LITEFINU_GAMEPAD=off");
        // Once per process: a return from the HOME menu doesn't come back through here.
        App::BootSound::start();

        idle = std::make_unique<Present::IdleScreen>(*screen, true,
            [](const std::string& line) { Biscotti::Log::info("%s", line.c_str()); });
        idle->showImage("/vol/content/screensaver.png");
        input = std::make_unique<Present::GamePadInput>(screen.get());
        remotes = std::make_unique<Present::AppRemotes>(*screen, App::kDataDir,
            [](const char* line) { Biscotti::Log::info("%s", line); });
        remotes->start();
        engine = std::make_unique<App::EngineThread>(*screen, *input, *loop);
        // The reason goes on both screens for about 10 s, then the Menu. The exit hook stops a
        // thread that started and was forced to fail (BISCOTTI_APP_FORCE_START_FAIL=1).
        if (!loop->checkStart(engine->start(), Present::startFailure(*screen, "the engine thread didn't start")))
            return false;
        countsLogged = OSGetSystemTime();
        mainPulse = Present::Heartbeat::watch("Main", Present::Heartbeat::mainStallMs());
        return true;
    };
    // A frame a vsync, which the screen waits for. The players' pictures go in the video box once
    // the engine thread has made them. Every 5 s the log gets the screen's draw counts.
    hooks.frame = [&] {
        mainPulse.beat();
        if (!videoSourceSet) {
            if (auto* source = engine->videoSource()) {
                screen->setVideoSource(source);
                videoSourceSet = true;
            }
        }
        input->poll();
        App::BootSound::poll();
        idle->frame();
        remotes->frame();
        screen->frame();
        Media::Audio::Output::logFrames();
        if (OSTicksToMilliseconds(OSGetSystemTime() - countsLogged) >= 5000) {
            auto counts = screen->takeCountLines();
            Biscotti::Log::info("screen: %s", counts.counts.c_str());
            if (!counts.warning.empty())
                Biscotti::Log::info("screen: %s", counts.warning.c_str());
            countsLogged = OSGetSystemTime();
        }
    };
    hooks.exit = [&] {
        // The screen lets go of the players' pictures before the engine thread ends the players,
        // and the sound's voices go back before the engine stops AX.
        if (screen)
            screen->setVideoSource(nullptr);
        App::BootSound::stop("stopped at the exit");
        Present::Heartbeat::remove();
        bool stopped = !engine || engine->stop();
        Present::Heartbeat::stop();
        if (!stopped) {
            // The engine thread may still use these, so they stay for the rest of the process.
            (void)engine.release();
            (void)remotes.release();
            (void)input.release();
            (void)idle.release();
            (void)screen.release();
            return;
        }
        engine.reset();
        remotes.reset();
        input.reset();
        idle.reset();
        screen.reset();
    };

    Biscotti::App app(APP_FOLDER, hooks, App::kDataDir);
    loop = &app;
    return app.run();
}
