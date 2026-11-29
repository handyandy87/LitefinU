// EngineThread.h's thread. Each loop, about 30 times a second, it takes the GamePad's presses and
// touches, takes the keyboard's answer, runs the engine, paints what changed of the page into the
// Screen's buffer and hands it over with the box the page leaves for video.

#include "EngineThread.h"

#include "BoundedWait.h"

#include "AppRemotes.h"
#include "AppSounds.h"
#include "CardFile.h"
#include "BiscottiApp.h"
#include "BiscottiBrowsing.h"
#include "BiscottiLog.h"
#include "ElementPlayers.h"
#include "EngineSupport.h"
#include "LoopPacing.h"
#include "ErrorPage.h"
#include "GamePadPage.h"
#include "Heartbeat.h"
#include "HomebrewCommunity.h"
#include "Keys.h"
#include "IdlePage.h"
#include "IdleScreen.h"
#include "OutOfMemory.h"
#include "OwnLoads.h"
#include "PageKeyboard.h"
#include "PageSounds.h"
#include "TitleFiles.h"
#include "TrailerService.h"
#include "UiPage.h"
#include "Touch.h"

#include <coreinit/debug.h>
#include <coreinit/time.h>
#include <malloc.h>
#include <vpad/input.h>

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <string>
#include <sys/stat.h>
#include <utility>
#include <vector>
#include <wiiucompat.h>

namespace App {

// No fs: in front: wut makes fs: the default device, and WebKit's path handling only takes a path
// as absolute when it starts with a slash.
const char* const kDataDir = "/vol/external01/wiiu/" APP_FOLDER;

namespace {

constexpr uint32_t kStackSize = 8 * 1024 * 1024;
// What stop() gives the thread to finish the engine's shutdown before it logs a line a second, up to
// Present::kExitHoldMs.
constexpr unsigned kStopMs = 5000;

// Litefin's modern build as fetch.sh makes it, or the placeholder page in a build without it. The
// first line of start.txt in the data folder takes its place, for a build served from a computer.
const char* const kContentStart = "file:///vol/content/" APP_FOLDER "/index.html";
// The same page as a file, and the folder with the overrides that go in front of its scripts. They
// are packed only into a build that has Litefin.
const char* const kContentIndex = "/vol/content/" APP_FOLDER "/index.html";
const char* const kOverridesDir = "/vol/content/overrides";
// LITEFINU_PLAY_WINDOW's default and most, in seconds.
constexpr double kDefaultPlayWindow = 10;
constexpr double kMostPlayWindow = 60;
// What pages see as their user agent and what the app's requests send: the engine's own, so the
// server and anything in front of it see a browser, and the console and the app after it. Litefin
// reads Tizen and webOS tokens and a Chrome version out of it, and none of them match.
const char* const kUserAgentSuffix = " (Nintendo WiiU; LitefinU)";
// The origin of the app's own page, which is the only one that gets window.wiiu.
const char* const kBridgeOrigin = "file://";
// Jellyfin answers a UDP broadcast on this port, and it is the one port the page may probe.
constexpr uint16_t kDiscoveryPort = 7359;
// A memory line this often.
constexpr double kMemoryPeriodMs = 10000;

double nowMs()
{
    return OSTicksToMicroseconds(OSGetSystemTime()) / 1000.0;
}

// What shows in place of the page when it doesn't load, under headline. With the network link down
// it says so.
std::string errorPage(const std::string& url, const std::string& error, bool linkDown, const char* headline)
{
    Present::ErrorPageOptions options;
    options.app = APP_NAME;
    options.address = Present::forLog(url);
    options.reason = error;
    options.headline = headline;
    options.noNetwork = linkDown;
    options.background = "#101010";
    options.text = "#eeeeee";
    options.dim = "#aaaaaa";
    options.muteSounds = !Present::AppSounds::forcedByEnv();
    return Present::errorPageHTML(options);
}

// The first line of start.txt in the data folder, or the content's start page without one.
std::string startURL(bool& fromFile)
{
    fromFile = false;
    std::string url = kContentStart;
    // The first line with its newline, at most 1023 bytes of it.
    char line[1024];
    ssize_t got = Present::readFileUpTo(std::string(kDataDir) + "/start.txt", line, sizeof(line) - 1);
    if (got > 0) {
        line[got] = '\0';
        if (char* end = static_cast<char*>(memchr(line, '\n', static_cast<size_t>(got))))
            end[1] = '\0';
        std::string text = line;
        while (!text.empty() && (text.back() == '\n' || text.back() == '\r' || text.back() == ' '))
            text.pop_back();
        if (!text.empty()) {
            url = text;
            fromFile = true;
        }
    }
    return url;
}

bool readFile(const std::string& path, std::string& out)
{
    FILE* file = fopen(path.c_str(), "rb");
    if (!file)
        return false;
    out.clear();
    char buffer[8192];
    size_t count;
    while ((count = fread(buffer, 1, sizeof(buffer), file)) > 0)
        out.append(buffer, count);
    fclose(file);
    return !out.empty();
}

// LITEFINU_UI_SCALE from env.txt: how much larger the page draws everything, for a GamePad that
// shows the picture at two thirds. Present::kMinUiScale to kMaxUiScale, which wiiu-layout.css is
// checked against, and 1 without it or outside them.
double uiScale()
{
    std::string note;
    double value = Present::parseUiScale(getenv("LITEFINU_UI_SCALE"), &note);
    if (!note.empty())
        Biscotti::Log::info("LITEFINU_UI_SCALE=%s", note.c_str());
    return value;
}

// LITEFINU_NATIVE_HLS from env.txt: off plays Litefin's HLS streams through hls.js over MSE
// instead of the engine's own HLS player.
bool nativeHls()
{
    return Present::flag("LITEFINU_NATIVE_HLS", true);
}

// LITEFINU_PLAY_WINDOW: seconds after an A press or a tap that a <video> start counts as asked for,
// kDefaultPlayWindow without it, 0 for WebKit's own rule. Litefin opens the player page on the
// press and calls play() once the file has opened, past WebKit's 1 s.
double playWindow()
{
    const char* text = getenv("LITEFINU_PLAY_WINDOW");
    if (!text || !*text)
        return kDefaultPlayWindow;
    char* end = nullptr;
    double value = strtod(text, &end);
    if (end == text || value < 0 || value > kMostPlayWindow) {
        Biscotti::Log::info("LITEFINU_PLAY_WINDOW=%s is not from 0 to %.0f, so %.0f", text, kMostPlayWindow, kDefaultPlayWindow);
        return kDefaultPlayWindow;
    }
    return value;
}

std::string userAgent()
{
    std::string agent = Biscotti::defaultUserAgent();
    return Present::flag("LITEFINU_USER_AGENT", true) ? agent + kUserAgentSuffix : agent;
}

// Litefin's index.html with the layout stylesheet, the page config and the overrides script first in
// its head, ahead of every script of Litefin's. False when the content has no overrides, in a build
// without Litefin, or when LITEFINU_OVERRIDES=off in env.txt leaves them out.
bool pageWithOverrides(std::string& html, double scale)
{
    if (!Present::flag("LITEFINU_OVERRIDES", true))
        return false;
    std::string style, script;
    if (!readFile(kContentIndex, html) || !readFile(std::string(kOverridesDir) + "/wiiu-layout.css", style)
        || !readFile(std::string(kOverridesDir) + "/wiiu-overrides.js", script))
        return false;
    size_t head = html.find("<head");
    size_t close = head == std::string::npos ? head : html.find('>', head);
    if (close == std::string::npos)
        return false;
    char config[96];
    snprintf(config, sizeof(config), "{\"uiScale\":%.3f,\"nativeHls\":%s,\"soundsForced\":%s}", scale, nativeHls() ? "true" : "false",
        Present::AppSounds::forcedByEnv() ? "true" : "false");
    // hideExit is the overrides' switch for taking Litefin's exit paths out, which they keep on
    // unless the page says otherwise. The page says so when the engine gave it an exit.
    html.insert(close + 1,
        "<style id=\"wiiu-layout\">" + style + "</style><script>window.WIIU_OVERRIDES=" + config
            + ";window.WIIU_OVERRIDES.hideExit=!(window.wiiu&&window.wiiu.has&&window.wiiu.has(\"exit\"));</script><script>"
            + script + "</script>");
    return true;
}

class Session {
public:
    Session(Present::Screen& screen, Present::GamePadInput& input, Biscotti::App& app, std::atomic<bool>& quitting,
        std::atomic<Present::VideoSource*>& videoSource)
        : m_screen(screen)
        , m_input(input)
        , m_app(app)
        , m_quitting(quitting)
        , m_videoSource(videoSource)
        , m_width(screen.pageWidth())
        , m_height(screen.pageHeight())
    {
    }

    void run();

private:
    Biscotti::ViewClient viewClient();
    Biscotti::TabClient tabClient();
    void loop();
    void applyInput();
    void applyForeground();
    void paint();
    void showError(const std::string& url, const std::string& error, const char* headline = APP_NAME " couldn't start.");
    void loadStart(Biscotti::View& view);
    void logMemory(const char* when);

    Present::Screen& m_screen;
    Present::GamePadInput& m_input;
    // The buttons and sticks: the framework's table with Keys.h's rows over it.
    Present::GamePadPage m_pad;
    // The Wii Remotes and Pro Controllers main started: the pointer to the page, their buttons as
    // the GamePad's.
    Present::RemotesPage m_remotes;
    Biscotti::App& m_app;
    std::atomic<bool>& m_quitting;
    std::atomic<Present::VideoSource*>& m_videoSource;
    int m_width;
    int m_height;
    Biscotti::Tab* m_tab { nullptr };
    // window.wiiu.idle, over the screensaver main made. It outlives the Tab.
    Present::IdlePage m_idle { Present::IdleScreen::shared() };
    double m_startTime { 0 };
    double m_loadStart { 0 };
    bool m_firstLoad { true };
    double m_memoryLogged { 0 };
    unsigned m_mostInUse { 0 };
    // A load that failed, for the loop to put the error page up in its place.
    std::string m_failedURL;
    std::string m_failedError;
    // The last "load: at" address, so a repeat of it isn't logged.
    Present::LoadLog m_loadLog;
    // The error page is up, for A and B and the page's own Try again.
    Present::ErrorState m_error;
    // The app's own loads, and a load the page started that the loop makes again with the overrides.
    App::OwnLoads m_ownLoads;
    bool m_overridesIn { false };
    bool m_loadAgain { false };
    std::string m_startURL;
    // The start page is the first line of start.txt, which the app can't put the overrides in front of.
    bool m_startFromFile { false };
    // The page's text fields and the keyboard. After m_screen, which it holds.
    Present::PageKeyboard<Present::Screen, Biscotti::View, Biscotti::TextField> m_keyboard { m_screen, [](const std::string& line) { Biscotti::Log::info("%s", line.c_str()); } };
    std::vector<Present::GamePadEvent> m_events;
    // Whether to skip the paint and sleep longer when nothing is going on, BISCOTTI_IDLE_SKIP.
    Present::LoopPacer m_pacer { false };
    // The app came to the front or went to the background since the last pass.
    bool m_foregroundMoved { false };
    std::vector<Present::Rect> m_changed;
    std::unique_ptr<Present::PageGestures<Biscotti::View>> m_gestures;
    // The stock UI sounds for taps and the keys the page uses, and window.wiiu.sound. Gone before
    // shutdown, which stops the audio.
    std::unique_ptr<Present::AppSounds> m_sounds;
    std::unique_ptr<Present::PageSounds> m_pageSounds;
    // window.wiiu.trailer's resolves, on a thread of their own. Null with LITEFINU_TRAILERS=0.
    std::unique_ptr<TrailerService> m_trailers;
};

void Session::run()
{
    m_startTime = nowMs();
    m_input.useSwitches();
    auto gestures = gestureOptions<Biscotti::View>();
    gestures.log = [](const char* line) { Biscotti::Log::info("%s", line); };
    gestures.logDrags = true;
    auto gestureSettings = Present::GestureSettings::fromEnvironment();
    // LITEFINU_FLING=0: the first move past the slop isn't scrolled, as in the other apps.
    gestureSettings.keepFirstMove = Present::GestureSettings::on(getenv("LITEFINU_FLING"));
    m_gestures = std::make_unique<Present::PageGestures<Biscotti::View>>(gestureSettings, OSTimerClockSpeed / 1000.0, gestures);
    mkdir((std::string(kDataDir) + "/data").c_str(), 0777);
    Biscotti::initialize(std::string(kDataDir) + "/data", "/vol/content/resources", [](const std::string& line) {
        Biscotti::Log::info("%s", line.c_str());
    });
    // The memory guard stopping the page's script puts the error page up, and A starts over.
    Biscotti::setMemoryExhaustedHandler(Present::OutOfMemory::mark);
    Biscotti::Log::info("engine up in %.0f ms", nowMs() - m_startTime);

    // After initialize, which sets up the network and the console's audio the players use, and
    // gone before shutdown, which stops the audio. Litefin plays through <video>, HLS by the
    // engine's own player, or hls.js feeding it over MSE.
    Media::PagePlayer::Options options;
    options.caFile = Biscotti::trustRootsFile();
    options.userAgent = userAgent();
    options.log = [](const std::string& line) { Biscotti::Log::info("media: %s", line.c_str()); };
    auto players = std::make_unique<Media::ElementPlayers>(std::move(options));
    Biscotti::setElementPlayers(players->factory(), players->slowestRate(), players->fastestRate());
    m_videoSource = &players->videoSource();
    double window = playWindow();
    Biscotti::setMediaInputWindow(window);
    if (window > 0)
        Biscotti::Log::info("media: a start within %.0f s of an A press or a tap plays, LITEFINU_PLAY_WINDOW=0 for WebKit's own rule", window);
    else
        Biscotti::Log::info("media: WebKit's own gesture rule (LITEFINU_PLAY_WINDOW=0)");
    {
        Present::TitleFiles title;
        Present::StdioAssetFiles packed("/vol/content/");
        m_sounds = std::make_unique<Present::AppSounds>();
        m_sounds->load(title, packed, "litefinu", [](const std::string& line) { Biscotti::Log::info("%s", line.c_str()); }, Present::AssetSource::Auto, true);
        m_pageSounds = std::make_unique<Present::PageSounds>(*m_sounds);
    }
    // The trailer calls go out with the engine's own user agent, without the app's suffix, since
    // InnerTube refuses one that names the Wii U.
    if (trailersOn()) {
        m_trailers = std::make_unique<TrailerService>(std::string(kDataDir) + "/trailer", Biscotti::trustRootsFile(), Biscotti::defaultUserAgent());
        if (!m_trailers->running()) {
            m_trailers.reset();
            Biscotti::Log::info("trailer: none, the worker thread didn't start");
        } else
            Biscotti::Log::info("trailer: window.wiiu.trailer for %s pages, LITEFINU_TRAILERS=0 for none", kBridgeOrigin);
    } else
        Biscotti::Log::info("trailer: none, LITEFINU_TRAILERS=0");
    {
        // The page paints straight into the screen's page buffer, which the GPU reads.
        Biscotti::Tab tab(m_width, m_height, viewClient(), tabClient(), m_screen.pagePixels(), m_screen.pageStride());
        m_tab = &tab;
        tab.view().setIdle(&m_idle);
        // Touches only while the GamePad shows the page.
        tab.view().setInput({ gamePadMirrors(), true, true });
        App::useLitefinControls(m_pad.controls());
        m_pad.attach(tab.view(), getenv, "litefinu");
        m_remotes.attach(tab.view(), "litefinu", Present::IdleScreen::shared());
        // The keyboard goes on the TV too when a remote or Pro Controller asked for it.
        m_keyboard.followInput();
        m_pad.onKeyDown([this](Biscotti::Key key, bool used) {
            if (m_pageSounds)
                m_pageSounds->key(key, used);
        });
        tab.view().setUserAgent(userAgent());
        if (m_sounds->on())
            tab.view().setSounds(m_pageSounds.get());
        m_startURL = startURL(m_startFromFile);
        // window.wiiu goes to the app's own page, which is the one packed into the content. A page
        // from start.txt, or from the server Litefin signs in to, comes from another origin and gets
        // none, and so does the page with LITEFINU_BRIDGE=off.
        if (m_startFromFile)
            Biscotti::Log::info("bridge: no window.wiiu for a start.txt page");
        else if (!Present::flag("LITEFINU_BRIDGE", true))
            Biscotti::Log::info("bridge: no window.wiiu, LITEFINU_BRIDGE=off");
        else {
            tab.view().setBridgeOrigins({ kBridgeOrigin });
            Biscotti::Log::info("bridge: window.wiiu for %s pages, LITEFINU_BRIDGE=off for none", kBridgeOrigin);
            // The page may probe the LAN for Jellyfin and nothing else, so its server screen can list
            // what answers.
            if (Present::flag("LITEFINU_DISCOVERY", true)) {
                tab.view().setDiscovery({ kDiscoveryPort });
                Biscotti::Log::info("discovery: window.wiiu.discovery for %s pages, UDP port %u only, LITEFINU_DISCOVERY=0 for none",
                    kBridgeOrigin, (unsigned)kDiscoveryPort);
            } else
                Biscotti::Log::info("discovery: none, LITEFINU_DISCOVERY=0");
            // The page may send Wake-on-LAN magic packets to port 7 or 9 of the console's own subnet,
            // ten a minute, so a sleeping Jellyfin server can be woken from the server screen.
            if (Present::flag("LITEFINU_WOL", true)) {
                tab.view().setWake(true);
                Biscotti::Log::info("wake: window.wiiu.wake for %s pages, magic packets to UDP 7 and 9 on the subnet only, LITEFINU_WOL=0 for none",
                    kBridgeOrigin);
            } else
                Biscotti::Log::info("wake: none, LITEFINU_WOL=0");
            // The details page's Share to Miiverse button posts to the homebrew community with it.
            // On unless HOMEBREW_COMMUNITY=0 in env.txt.
            if (Present::flag("HOMEBREW_COMMUNITY", true)) {
                auto own = Present::ownTitle();
                std::string ids;
                tab.view().setCommunity(Present::homebrewCommunityConfig(own.titleId, own.accessKey, &ids, Present::homebrewEnv, "litefinu"));
                Biscotti::Log::info("community: the homebrew community on the revival there, %s", own.note.c_str());
                Biscotti::Log::info("community: ids %s", ids.c_str());
            } else
                Biscotti::Log::info("community: none, HOMEBREW_COMMUNITY=0");
        }
        Biscotti::Log::info("load: start page %s, %s", Present::forLog(m_startURL).c_str(),
            m_startFromFile ? "from start.txt" : "from the app's content, start.txt in the data folder for another");
        Biscotti::Log::info("playback: HLS through %s", nativeHls() ? "the engine's player, LITEFINU_NATIVE_HLS=off for hls.js" : "hls.js, LITEFINU_NATIVE_HLS is off");
        loadStart(tab.view());
        loop();
        m_tab = nullptr;
    }
    // The main thread took the players' pictures off the screen before it asked this thread to
    // finish, and elements the collector hasn't gotten to yet let go of theirs here.
    Biscotti::setElementPlayers(nullptr);
    m_videoSource = nullptr;
    players.reset();
    m_pageSounds.reset();
    m_sounds.reset();
    Biscotti::shutdown();
}

// The start page, with the overrides ahead of Litefin's scripts when it's the one in the content.
// The engine has no hook that runs before a page's own scripts, so the app reads the page and gives
// it to loadHTML at the page's own address.
void Session::loadStart(Biscotti::View& view)
{
    m_loadLog.forget();
    std::string html;
    double scale = uiScale();
    m_ownLoads.own(nowMs());
    m_overridesIn = !m_startFromFile && pageWithOverrides(html, scale);
    if (m_overridesIn) {
        Biscotti::Log::info("load: overrides ahead of Litefin's scripts, picture size %.2f", scale);
        view.loadHTML(html, m_startURL);
        return;
    }
    Biscotti::Log::info("load: no overrides (%s)", m_startFromFile ? "a start.txt page" : "none packed, or LITEFINU_OVERRIDES=off");
    view.load(m_startURL);
}

Biscotti::ViewClient Session::viewClient()
{
    Biscotti::ViewClient client;
    if (m_trailers)
        client.trailer = [this](const std::string& json) { m_trailers->request(json); };
    client.loadStarted = [this] {
        m_loadStart = nowMs();
        bool tryAgain = m_error.loadStarted();
        if (tryAgain)
            Biscotti::Log::info("error: Try again from the page, loading");
        if (m_ownLoads.started(m_loadStart, tryAgain) && m_overridesIn)
            m_loadAgain = true;
    };
    client.loadFinished = [this] {
        Biscotti::Log::info("load: finished in %.0f ms%s, malloc in use %u KiB", nowMs() - m_loadStart,
            m_firstLoad ? ", the first since start" : "", static_cast<unsigned>(wiiu_malloc_in_use()) / 1024);
        if (m_firstLoad)
            Biscotti::Log::info("load: page up %.0f ms after start", nowMs() - m_startTime);
        m_firstLoad = false;
        m_app.pageLoaded();
    };
    client.urlChanged = [this](const std::string& url) {
        std::string at = m_loadLog.at(url);
        if (!at.empty())
            Biscotti::Log::info("load: at %s", at.c_str());
    };
    client.loadFailed = [](const std::string& url, const std::string& error) {
        Biscotti::Log::error("load: failed %s: %s", Present::forLog(url).c_str(), Present::cutAddresses(error).c_str());
    };
    client.alert = [](const std::string& message) { Biscotti::Log::info("alert: %s", Present::cutAddresses(message).c_str()); };
    // The page's window.wiiu.exit(). The App asks ProcUI for the Menu, and the loop ends when ProcUI
    // says so.
    client.exitRequested = [this] {
        if (!m_app.exitRequested())
            Biscotti::Log::info("exit: the page asked to leave, back to the Wii U Menu");
        m_app.requestExit();
    };
    // What's in a field stays out of the log, since it can be a password or a server address.
    client.textFieldFocused = [this](const Biscotti::TextField& field) { m_keyboard.focused(field); };
    // A tap on the field that kept focus after its keyboard closed. A tap while one is up does nothing.
    client.textFieldTapped = [this](const Biscotti::TextField& field) { m_keyboard.tapped(field); };
    client.textFieldBlurred = [this] { m_keyboard.blurred(); };
    return client;
}

Biscotti::TabClient Session::tabClient()
{
    Biscotti::TabClient client;
    // The error page loads from the loop, once the failed load is done with.
    client.pageFailed = [this](const std::string& url, const std::string& error, int) {
        Biscotti::Log::info("load: %s didn't load: %s", Present::forLog(url).c_str(), Present::cutAddresses(error).c_str());
        m_failedURL = url;
        m_failedError = error;
    };
    client.certificateRejected = [this](const std::string& url, const std::string& host, const Biscotti::Certificate& certificate) {
        Biscotti::Log::info("load: %s's certificate didn't check out: %s", host.c_str(), certificate.errorText.c_str());
        m_failedURL = url;
        m_failedError = "The server's certificate didn't check out.";
    };
    // The app is one page, so a page that opens a window gets none.
    client.newWindow = [](const std::string& url) -> Biscotti::Tab* {
        Biscotti::Log::info("load: no window for %s", Present::forLog(url).c_str());
        return nullptr;
    };
    return client;
}

void Session::loop()
{
    m_input.setRepeat(m_pad.repeatButtons(), OSMillisecondsToTicks(400), OSMillisecondsToTicks(80));
    m_memoryLogged = nowMs();
    logMemory("at start");
    // A pass that takes longer than HEARTBEAT_ENGINE_STALL_MS gets a record in log.txt.
    Present::Heartbeat::Pulse pulse = Present::Heartbeat::watch("Engine", Present::Heartbeat::engineStallMs());
    // The keyboard's lines to log.txt, and the ones around each swkbd call written out at once.
    m_screen.setKeyboardLog([](const std::string& line) { Biscotti::Log::info("%s", line.c_str()); });
    m_screen.setKeyboardTrace([](const std::string& line) { wiiu_diag_now(WIIU_LOG_INFO, line.data(), line.size()); });
    m_pacer = Present::LoopPacer(Present::flag("BISCOTTI_IDLE_SKIP", false));
    if (m_pacer.enabled())
        Biscotti::Log::info("loop: BISCOTTI_IDLE_SKIP=1, a still page skips the paint and sleeps up to %d ms", Present::kIdleSleepMs);
    while (!m_quitting) {
        pulse.beat();
        double loopStart = nowMs();
        applyForeground();
        applyInput();
        m_keyboard.frame(m_tab->view());
        m_error.frame();
        Biscotti::iterate();
        if (m_trailers) {
            for (auto& script : m_trailers->takeScripts())
                m_tab->view().runJavaScript(script);
        }
        if (Present::OutOfMemory::take())
            showError(m_startURL, Present::OutOfMemory::kText, APP_NAME " stopped the page.");
        m_idle.poll(m_tab->view());
        if (!m_failedURL.empty())
            showError(std::exchange(m_failedURL, { }), std::exchange(m_failedError, { }));
        if (std::exchange(m_loadAgain, false)) {
            Biscotti::Log::info("load: the page loaded itself, the start page again with the overrides");
            loadStart(m_tab->view());
        }
        Present::LoopPass pass;
        pass.input = !m_events.empty();
        pass.pageWantsFrame = m_tab->view().wantsFrame();
        pass.appBusy = m_foregroundMoved || m_keyboard.fieldFocused() || m_gestures->layer().active();
        pass.floorMs = m_gestures->loopFloorMs();
        m_foregroundMoved = false;
        Present::LoopPlan plan = m_pacer.next(pass, loopStart);
        std::string modeLine = m_pacer.takeLine();
        if (!modeLine.empty())
            Biscotti::Log::info("%s", modeLine.c_str());
        if (plan.paint)
            paint();
        if (loopStart - m_memoryLogged >= kMemoryPeriodMs) {
            m_memoryLogged = loopStart;
            logMemory("every 10 s");
        }
        // About 30 times a second, 60 while a finger or a glide moves the page, and the rest of the
        // time goes to the main thread's frames. With BISCOTTI_IDLE_SKIP=1 a still page sleeps up
        // to 100 ms instead, in slices that a GamePad event cuts short.
        int sleepMs = Present::sleepLeft(plan.sleepMs, nowMs() - loopStart);
        auto sleepFor = [](int ms) { OSSleepTicks(OSMillisecondsToTicks(ms)); };
        if (plan.paint)
            sleepFor(sleepMs);
        else
            Present::sleepUntilInput(sleepMs, [this] { return m_input.pending(); }, sleepFor);
    }
    Present::Heartbeat::remove();
}

// What the GamePad did since the last loop, in order, as the main thread read it at every frame.
void Session::applyInput()
{
    using Kind = Present::GamePadEvent::Kind;
    m_events.clear();
    m_input.take(m_events);
    // A text field focused from here to the end is the user's doing, PageKeyboard.h.
    m_keyboard.inputStarts();
    auto& view = m_tab->view();
    size_t padEvents = m_events.size();
    // The remotes' pointer goes to the page here, and their buttons come after the GamePad's.
    m_remotes.apply(view, m_width, m_height, m_events);
    // A touch lands on the page where the GamePad shows it, which is where the TV shows it too.
    Present::Rect shown = m_screen.pageRect(false);
    for (auto& event : m_events) {
        if (event.kind == Kind::TouchDown || event.kind == Kind::TouchMove || event.kind == Kind::TouchUp) {
            // The sound's hit test goes first, so it sees the page the finger landed on.
            if (shown.width && shown.height) {
                int x = std::clamp((event.x - shown.x) * m_width / shown.width, 0, m_width - 1);
                int y = std::clamp((event.y - shown.y) * m_height / shown.height, 0, m_height - 1);
                if (event.kind == Kind::TouchDown)
                    m_pageSounds->touchDown(view, x, y);
                else if (event.kind == Kind::TouchMove)
                    m_pageSounds->touchMove(view, x, y);
                else
                    m_pageSounds->touchUp(view, x, y);
            }
        }
        if (m_gestures->apply(event, view, shown, m_width, m_height))
            continue;
        if (event.kind == Kind::Press && event.button == VPAD_BUTTON_A) {
            if (m_error.active()) {
                m_error.retry();
                Biscotti::Log::info("error: A, trying again");
                Biscotti::Log::info("load: trying %s again", Present::forLog(m_startURL).c_str());
                loadStart(view);
                continue;
            }
            // A on the text field that has focus brings the keyboard back.
            if (m_keyboard.pressA(view))
                continue;
        }
        // B has nothing to go back to here, and only HOME or the Leave button leaves.
        if (event.kind == Kind::Press && event.button == VPAD_BUTTON_B && m_error.active()) {
            continue;
        }
        m_pad.button(view, event);
    }
    m_pad.sticks(view, m_input, nowMs());
    m_gestures->step(view, OSGetSystemTime());
    auto pressed = [](const Present::GamePadEvent& event) {
        return event.kind == Present::GamePadEvent::Kind::TouchDown || event.kind == Present::GamePadEvent::Kind::Press;
    };
    bool padPressed = std::any_of(m_events.begin(), m_events.begin() + padEvents, pressed);
    bool remotePressed = std::any_of(m_remotes.events().begin(), m_remotes.events().end(), [](const Present::WiimoteEvent& event) {
        return event.kind == Present::WiimoteEvent::Kind::Press || event.kind == Present::WiimoteEvent::Kind::PointerDown;
    });
    if (remotePressed || padPressed)
        m_keyboard.inputFrom(remotePressed);
    m_keyboard.inputEnds(std::any_of(m_events.begin(), m_events.end(), pressed));
}

// HOME coming up and going away, as Biscotti::App queued them. The page is
// marked hidden and visible, which fires visibilitychange and window.wiiu's event, and Litefin
// pauses playback and closes its socket on the one and opens it on the other. The players stop and
// start themselves from their own ProcUI callbacks.
void Session::applyForeground()
{
    while (auto foreground = m_app.takeForeground()) {
        bool pass = Present::flag("LITEFINU_FOREGROUND", true);
        Biscotti::Log::info("foreground: %s, the page %s", *foreground ? "acquired" : "released",
            pass ? (*foreground ? "visible" : "hidden") : "left alone, LITEFINU_FOREGROUND=off");
        if (pass)
            m_tab->setVisible(*foreground);
        m_foregroundMoved = true;
    }
}

void Session::paint()
{
    auto& view = m_tab->view();
    // The main thread's frames skip copying the page while it's locked, and show the last one.
    m_screen.lockPage();
    m_changed.clear();
    view.paint([this](const uint32_t*, int, int x, int y, int width, int height) {
        m_changed.push_back({ x, y, width, height });
    });
    Present::Rect box;
    bool boxShown = view.videoRect(box.x, box.y, box.width, box.height);
    m_screen.unlockPage(m_changed, boxShown ? &box : nullptr, 0);
    // The motors stay still while a video is up.
    m_remotes.setMediaPlaying(boxShown);
}

void Session::showError(const std::string& url, const std::string& error, const char* headline)
{
    m_error.show();
    bool linkDown = !Biscotti::linkUp();
    Biscotti::Log::info("load: error page%s", linkDown ? ", no network" : "");
    m_ownLoads.own(nowMs());
    m_tab->view().loadErrorPage(errorPage(url, error, linkDown, headline), url);
}

// The heap as malloc sees it: what's in use now and the most since start, and what's free in what it
// has from sbrk. The count of free pieces, which every malloc looks through, needs a walk of the
// heap with interrupts off, so it's only there with MEMORY_STATS_WALK=1.
void Session::logMemory(const char* when)
{
    unsigned inUse = static_cast<unsigned>(wiiu_malloc_in_use());
    unsigned arena = static_cast<unsigned>(wiiu_malloc_arena());
    m_mostInUse = std::max(m_mostInUse, inUse);
    char chunks[48] = "";
    struct wiiu_malloc_survey walked;
    if (wiiu_malloc_survey(&walked))
        snprintf(chunks, sizeof chunks, " in %u free chunks", static_cast<unsigned>(walked.freeChunks));
    Biscotti::Log::info("memory: %s, malloc in use %u KiB, the most %u KiB, %u KiB free of %u KiB%s", when, inUse / 1024, m_mostInUse / 1024,
        (arena > inUse ? arena - inUse : 0) / 1024, arena / 1024, chunks);
}

} // namespace

bool gamePadMirrors()
{
    return Present::flag("LITEFINU_GAMEPAD", true);
}

// WEBKIT_CURL_VERBOSE=1 sends curl's account of each request to the system log, a JSC_ name sets
// one of JavaScriptCore's options, LITEFINU_GAMEPAD picks what the GamePad shows, LITEFINU_UI_SCALE
// makes the page larger, LITEFINU_OVERRIDES=off leaves the overrides out, LITEFINU_BRIDGE=off keeps
// window.wiiu off the page, LITEFINU_DISCOVERY=0 keeps the page from looking for servers on the
// network, LITEFINU_WOL=0 keeps it from waking one, LITEFINU_FOREGROUND=off keeps HOME from hiding the page, LITEFINU_USER_AGENT=off sends
// the engine's user agent as it is, LITEFINU_NATIVE_HLS=off plays HLS through hls.js,
// LITEFINU_PLAY_WINDOW sets how long after a press a video may start and LITEFINU_BOOT_SOUND=0
// skips the jingle. Each line goes in the log.
void readEnvironment()
{
    wiiu_env_read((std::string(kDataDir) + "/env.txt").c_str());
}

EngineThread::EngineThread(Present::Screen& screen, Present::GamePadInput& input, Biscotti::App& app)
    : m_screen(screen)
    , m_input(input)
    , m_app(app)
{
}

EngineThread::~EngineThread()
{
    // A thread still running keeps its stack.
    if (stop())
        free(m_stack);
}

bool EngineThread::start()
{
    m_stack = memalign(16, kStackSize);
    if (!m_stack)
        return false;
    // An 8 MiB stack, since layout and script go deeper than the main thread's stack allows, and a
    // step under the main thread on its core. Cafe OS doesn't time-slice threads of the same
    // priority, so the main thread still gets in to answer HOME and put a frame up at every vsync.
    // Core 1 and 17 in the placement table's ENGINE row.
    int core = 1, priority = 17;
    wiiu_thread_place("ENGINE", &core, &priority);
    m_started = OSCreateThread(&m_thread, threadMain, 0, reinterpret_cast<char*>(this), static_cast<uint8_t*>(m_stack) + kStackSize,
        kStackSize, priority, static_cast<OSThreadAttributes>(wiiu_thread_affinity(core)));
    if (!m_started)
        return false;
    OSSetThreadName(&m_thread, "engine");
    OSResumeThread(&m_thread);
    return true;
}

// The exit's wait for window.wiiu.community's threads, taken out of the engine's kStopMs.
constexpr unsigned kCommunityStopMs = 1500;

// Stops the community posts' threads before the engine thread goes, and answers how long it took.
static unsigned stopCommunity()
{
    OSTime start = OSGetSystemTime();
    bool ended = Biscotti::stopCommunity(kCommunityStopMs);
    auto ms = static_cast<unsigned>(OSTicksToMilliseconds(OSGetSystemTime() - start));
    Biscotti::Log::info("exit: community threads %s in %u ms", ended ? "ended" : "still in the library, left to the process's end", ms);
    return ms < kCommunityStopMs ? ms : kCommunityStopMs;
}

bool EngineThread::stop()
{
    if (m_abandoned)
        return false;
    if (!m_started)
        return true;
    // Community posts stop first, so none is in the library while the page goes, and the engine's
    // wait gets what's left of kStopMs.
    unsigned communityMs = stopCommunity();
    m_quitting = true;
    if (!Present::joinHolding(m_thread, kStopMs - communityMs, Present::kExitHoldMs - communityMs, "engine thread")) {
        m_abandoned = true;
        return false;
    }
    m_started = false;
    return true;
}

int EngineThread::threadMain(int, const char** argv)
{
    // argv is the EngineThread that start() handed OSCreateThread.
    auto* thread = static_cast<EngineThread*>(const_cast<void*>(static_cast<const void*>(argv)));
    Session session(thread->m_screen, thread->m_input, thread->m_app, thread->m_quitting, thread->m_videoSource);
    session.run();
    return 0;
}

} // namespace App
