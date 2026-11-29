// The engine thread: Litefin in a Tab, the players behind its <video> elements, the GamePad and
// the keyboard. It runs on core 1 with JavaScriptCore's own threads, since the collector stops the
// threads it scans by keeping that core to itself, and it only reaches the main thread through the
// Screen and videoSource().

#pragma once

#include "BiscottiApp.h"
#include "GamePadInput.h"
#include "Screen.h"

#include <atomic>
#include <coreinit/thread.h>

namespace App {

// The folder on the SD card with log.txt, env.txt, start.txt and what the engine keeps between
// runs: /vol/external01/wiiu/ and the app's name in lowercase, APP_FOLDER from the build.
extern const char* const kDataDir;

// Sets an environment variable for each name=value line in env.txt in the data folder, for the
// app's and the engine's switches. Before anything reads one, so before the screen starts.
void readEnvironment();

// Whether the GamePad shows the TV's picture, which it does unless env.txt has LITEFINU_GAMEPAD=off.
// After readEnvironment.
bool gamePadMirrors();

class EngineThread {
public:
    // input is the GamePad the main thread reads at every frame, taken in order on this thread.
    // app has ProcUI's release and acquire, which this thread takes in order and hands the page, and
    // takes the page's exit.
    EngineThread(Present::Screen&, Present::GamePadInput& input, Biscotti::App& app);
    ~EngineThread();

    EngineThread(const EngineThread&) = delete;
    EngineThread& operator=(const EngineThread&) = delete;

    // Starts the thread. False when it couldn't be made.
    bool start();
    // Asks the thread to finish and waits for it. It ends the players on the way out, so the screen
    // has to let go of videoSource() first.
    // Waits up to 5 s for the thread to end. false when it's still running: it's left alone, and
    // this object and everything the thread uses have to stay.
    bool stop();

    // Where the video box's pictures come from once the thread has made the players, null before.
    // For the main thread, which hands it to the screen.
    Present::VideoSource* videoSource() const { return m_videoSource; }

private:
    static int threadMain(int, const char**);

    Present::Screen& m_screen;
    Present::GamePadInput& m_input;
    Biscotti::App& m_app;
    OSThread m_thread;
    void* m_stack { nullptr };
    bool m_started { false };
    bool m_abandoned { false };
    std::atomic<bool> m_quitting { false };
    std::atomic<Present::VideoSource*> m_videoSource { nullptr };
};

} // namespace App
