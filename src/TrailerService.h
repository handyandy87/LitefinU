// window.wiiu.trailer for LitefinU: the page's requests go to a thread of their own, which walks
// Trailer.h's resolver over the engine's curl with the engine's user agent, and the answers come
// back to the engine thread as "wiiutrailer" events for View::runJavaScript.
//
// A muxed rung plays as its googlevideo url. An adaptive pair plays as HLS the engine's player
// reads: a master with the audio as a rendition, and a media playlist each, written to the folder
// and named afresh for every answer, so the <video> loads it as a new source. Only the latest
// answer's files are kept.
//
// A cancel for the request being resolved, or a new resolve, stops that resolve between its HTTP
// steps, so the worker is free for the next one.
//
// Env switch (env.txt): LITEFINU_TRAILERS=0 leaves window.wiiu.trailer out, and the page hides its
// trailer button as it does without one. LITEFINU_TRAILER_ABORT=0 lets a running resolve finish
// before the next request starts.
#pragma once

#include "Trailer.h"

#include <atomic>
#include <condition_variable>
#include <deque>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

namespace Media {
class Thread;
}

class TrailerService {
public:
    TrailerService(std::string folder, std::string caFile, std::string userAgent);
    ~TrailerService();
    // Asks the worker to finish without waiting for it, so it's done by the time the destructor is.
    void stop();

    // False when the worker thread didn't start, so no request would ever be answered.
    bool running() const { return m_started; }

    // TrailerBridge.h's JSON, from ViewClient::trailer on the engine thread.
    void request(const std::string& json);
    // The scripts for View::runJavaScript, on the engine thread each loop.
    std::vector<std::string> takeScripts();

private:
    struct Op {
        std::string op;
        int request { 0 };
        std::string videoId;
        std::string why;
    };

    void run();
    void post(int request, const Trailer::PageAnswer&);

    std::string m_folder;
    std::string m_caFile;
    std::string m_userAgent;
    std::mutex m_lock;
    std::condition_variable m_wake;
    std::deque<Op> m_ops;
    std::vector<std::string> m_scripts;
    std::atomic<bool> m_stop { false };
    // Set when the running resolve's request is canceled or replaced; the resolver checks it
    // between HTTP steps and curl stops on it.
    std::atomic<bool> m_abort { false };
    // The page's latest request, the one a step may name.
    int m_current { 0 };
    // The request the worker is resolving, 0 when idle; under m_lock.
    int m_running { 0 };
    unsigned m_serial { 0 };
    std::vector<std::string> m_written;
    std::unique_ptr<Media::Thread> m_thread;
    bool m_started { false };
};

// LITEFINU_TRAILERS: on unless it is 0, off, false or no, in any case.
bool trailersOn();
