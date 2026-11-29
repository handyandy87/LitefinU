#include "TrailerService.h"

#include "CurlFetcher.h"
#include "Json.h"
#include "Thread.h"

#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <sys/stat.h>
#include <unistd.h>

#ifdef __WIIU__
#include <coreinit/debug.h>
#endif

namespace {

void logLine(const std::string& line)
{
#ifdef __WIIU__
    OSReport("%s\n", line.c_str());
#else
    fprintf(stderr, "%s\n", line.c_str());
#endif
}

int64_t steadySeconds()
{
    return std::chrono::duration_cast<std::chrono::seconds>(std::chrono::steady_clock::now().time_since_epoch()).count();
}

// The resolver's network: a POST a fetcher, since the headers change per client, and one range
// fetcher kept for the segment indexes and the deep read.
class CurlHttp final : public Trailer::Http {
public:
    CurlHttp(const std::string& caFile, const std::string& userAgent, const std::atomic<bool>& stop)
        : m_stop(stop)
    {
        m_options.caFile = caFile;
        m_options.userAgent = userAgent;
        m_options.connectSeconds = 10;
        m_options.stallSeconds = 10;
        m_options.totalSeconds = 20;
        // A dubbed video's whole answer is about 300 KB.
        m_options.maxBody = 2 * 1024 * 1024;
        m_ranges = std::make_unique<Media::CurlFetcher>(m_options);
    }

    Trailer::Reply post(const std::string& url, const std::vector<std::string>& headers, const std::string& body) override
    {
        Media::CurlFetcher::Options options = m_options;
        options.headers = headers;
        Media::CurlFetcher fetcher(options);
        return reply(fetcher.post(url, body, m_stop));
    }

    Trailer::Reply getRange(const std::string& url, uint64_t offset, uint64_t length) override
    {
        return reply(m_ranges->getRange(url, offset, length, m_stop));
    }

private:
    static Trailer::Reply reply(const Media::Response& response)
    {
        Trailer::Reply out;
        out.status = response.status;
        out.body.assign(response.body.begin(), response.body.end());
        out.error = response.error;
        return out;
    }

    const std::atomic<bool>& m_stop;
    Media::CurlFetcher::Options m_options;
    std::unique_ptr<Media::CurlFetcher> m_ranges;
};

} // namespace

static bool abortOn()
{
    const char* value = getenv("LITEFINU_TRAILER_ABORT");
    return !value || (strcmp(value, "0") && strcmp(value, "off"));
}

bool trailersOn()
{
    const char* value = getenv("LITEFINU_TRAILERS");
    return !value || (strcmp(value, "0") && strcmp(value, "off"));
}

TrailerService::TrailerService(std::string folder, std::string caFile, std::string userAgent)
    : m_folder(std::move(folder))
    , m_caFile(std::move(caFile))
    , m_userAgent(std::move(userAgent))
    , m_thread(std::make_unique<Media::Thread>())
{
    mkdir(m_folder.c_str(), 0777);
    m_started = m_thread->start(256 * 1024, [this] { run(); }, Media::placed("PROBE"), "Trailer resolve");
}

TrailerService::~TrailerService()
{
    {
        std::lock_guard<std::mutex> locker(m_lock);
        m_stop = true;
        m_abort = true;
        m_wake.notify_all();
    }
    m_thread->join();
    for (auto& path : m_written)
        unlink(path.c_str());
}

void TrailerService::request(const std::string& json)
{
    App::JsonValue value;
    if (!App::parseJson(json, value) || !value.isObject())
        return;
    Op op { value["op"].string(), static_cast<int>(value["request"].integer()), value["videoId"].string(), value["why"].string() };
    std::lock_guard<std::mutex> locker(m_lock);
    // A new resolve makes every queued one older than it moot.
    if (op.op == "resolve") {
        m_ops.clear();
        m_current = op.request;
    }
    // A resolve that's running for the old request is moot once it's canceled or replaced.
    if ((op.op == "resolve" || (op.op == "cancel" && op.request == m_current)) && m_running && abortOn()) {
        logLine("trailer: stopping request " + std::to_string(m_running) + " for " + op.op + " " + std::to_string(op.request));
        m_abort = true;
    }
    m_ops.push_back(op);
    m_wake.notify_all();
}

std::vector<std::string> TrailerService::takeScripts()
{
    std::lock_guard<std::mutex> locker(m_lock);
    return std::exchange(m_scripts, { });
}

void TrailerService::post(int request, const Trailer::PageAnswer& answer)
{
    for (auto& path : m_written)
        unlink(path.c_str());
    m_written.clear();
    std::string script = answer.script;
    if (!Trailer::writeFiles(answer, m_folder, m_written)) {
        logLine("trailer: couldn't write the playlists for request " + std::to_string(request));
        for (auto& path : m_written)
            unlink(path.c_str());
        m_written.clear();
        script = Trailer::answerFor(request, Trailer::Result(), m_folder, 0).script;
    }
    std::lock_guard<std::mutex> locker(m_lock);
    m_scripts.push_back(script);
}

void TrailerService::run()
{
    CurlHttp http(m_caFile, m_userAgent, m_abort);
    Trailer::Resolver resolver(http, steadySeconds, logLine);
    resolver.setAbort([this] { return m_abort.load(); });
    // Whether the resolver holds a rung that played, for a replay of the same video.
    bool held = false;
    while (true) {
        Op op;
        {
            std::unique_lock<std::mutex> locker(m_lock);
            m_wake.wait(locker, [this] { return m_stop || !m_ops.empty(); });
            if (m_stop)
                return;
            op = m_ops.front();
            m_ops.pop_front();
            // A step or a cancel for anything but the latest request is moot.
            if (op.request != m_current || (op.op != "resolve" && op.op != "step"))
                continue;
            m_abort = m_stop.load();
            m_running = op.request;
        }
        Trailer::Result result;
        if (op.op == "resolve") {
            // A replay of the same video keeps its rung, with new urls when they're due.
            if (held && resolver.videoId() == op.videoId)
                result = resolver.refreshDue() ? resolver.refresh() : resolver.again();
            else
                result = resolver.resolve(op.videoId);
        } else if (op.op == "step") {
            result = resolver.step(op.why.empty() ? "no reason given" : op.why);
        }
        {
            std::lock_guard<std::mutex> locker(m_lock);
            m_running = 0;
        }
        if (m_stop)
            return;
        // A canceled resolve leaves the resolver mid-walk, so the next one starts over.
        if (result.why == "canceled") {
            held = false;
            continue;
        }
        held = result.kind == Trailer::Result::Kind::Play;
        post(op.request, Trailer::answerFor(op.request, result, m_folder, ++m_serial));
    }
}
