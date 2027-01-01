// A YouTube trailer's streams, resolved on the console. Plain C++ with the network behind Http, so
// the Mac tests it with recorded answers and made-up failures.
//
// The walk is the Leanback client's: an anonymous TVHTML5 guide call mints a visitor id, then the
// player call goes out as VISIONOS 1.02 with it, then as ANDROID 20.10.38. VISIONOS has no muxed
// formats and its adaptive urls serve through. ANDROID's adaptive urls stop serving about a minute
// in on most answers, so one 4 KB read at the end of its video stream decides whether its pairs go
// on the ladder; its itag 18 serves through either way.
//
// The ladder is what the console plays for a trailer, best first: 22 (720p muxed), the H.264 and AAC
// pairs 136+140, 135+140 and 134+140 (139 when an answer has no 140), then 18 (360p muxed). Nothing
// above 720p, 1280 wide or 30 fps, no VP9, no AV1, no Opus. A rung that fails to start steps to the
// next one down. When a client's rungs run out the next client is asked, and the clients already
// tried are not asked again. An answer says how long its urls last; a refresh asks the same client
// again and stays on the same rung, or the nearest one below it.
//
// Nothing here logs a url, a visitor id or a body: log lines carry clients, itags, statuses and counts.
#pragma once

#include <cstdint>
#include <functional>
#include <string>
#include <utility>
#include <vector>

namespace Trailer {

// What the network gives back: the HTTP status, 0 when nothing answered, and the body.
struct Reply {
    int status { 0 };
    std::string body;
    std::string error;
    bool ok() const { return status >= 200 && status < 300; }
};

class Http {
public:
    virtual ~Http() = default;
    virtual Reply post(const std::string& url, const std::vector<std::string>& headers, const std::string& body) = 0;
    // length bytes from offset.
    virtual Reply getRange(const std::string& url, uint64_t offset, uint64_t length) = 0;
};

// Byte offsets as YouTube gives them, end included.
struct Range {
    uint64_t start { 0 };
    uint64_t end { 0 };
    bool valid() const { return end > start; }
    uint64_t length() const { return end - start + 1; }
};

struct Format {
    int itag { 0 };
    std::string url;
    std::string mime;
    int width { 0 };
    int height { 0 };
    int fps { 0 };
    int bitrate { 0 };
    uint64_t contentLength { 0 };
    Range init;
    Range index;
    std::string codecs() const;
    bool avc() const;
    bool aac() const;
};

struct Answer {
    std::string status;
    std::string reason;
    std::string title;
    double length { 0 };
    bool live { false };
    std::vector<Format> muxed;
    std::vector<Format> adaptive;
    // When the answer's urls stop working on the resolver's clock, from expiresInSeconds, 0 when it
    // doesn't say.
    int64_t expiresAt { 0 };
};

// False when the text isn't a player answer.
bool parsePlayer(const std::string& json, int64_t now, Answer&);
// responseContext.visitorData of a guide answer, empty without one.
std::string visitorOf(const std::string& json);

struct Client {
    const char* name;
    const char* version;
    const char* id;
    // Whether the client's adaptive urls get the deep read before they go on the ladder.
    bool probe;
};
const std::vector<Client>& clients();

enum class Verdict {
    Playable,
    // Age, sign-in to watch, private, removed: no other client changes it, so nothing is retried.
    Refused,
    // Anything else not OK, the bot check among them: the next client may answer.
    TryNext,
};
Verdict verdict(const Answer&);

struct Segment {
    uint64_t offset { 0 };
    uint64_t length { 0 };
    double seconds { 0 };
};

// The segments a sidx box lists, with offsets in the file: the box starts at indexStart. Empty when
// the bytes aren't a sidx.
std::vector<Segment> parseSidx(const std::string& bytes, uint64_t indexStart);

struct Rung {
    // "22", "136+140", "18".
    std::string name;
    Format video;
    // itag 0 on a muxed rung.
    Format audio;
    std::vector<Segment> videoSegments;
    std::vector<Segment> audioSegments;
    bool muxed() const { return !audio.itag; }
};

// The rungs of one answer, best first. withPairs false leaves the adaptive pairs out.
std::vector<Rung> ladder(const Answer&, bool withPairs);

// The HLS for an adaptive rung: a master with the audio as a rendition, and a media playlist each
// for video and audio, fMP4 by byte range. The master names the two by the urls given.
std::string masterPlaylist(const Rung&, const std::string& videoUrl, const std::string& audioUrl);
std::string mediaPlaylist(const Format&, const std::vector<Segment>&);

// The page's message for a trailer that won't play.
constexpr const char* kCantPlay = "This trailer can't be played here";

// Seconds before the urls expire that a refresh is due.
constexpr int64_t kRefreshMargin = 300;
// A video at least this long gets ANDROID's deep read; a shorter one serves whole either way.
constexpr double kWindowSeconds = 60;

struct Result {
    enum class Kind { Play, Refused, Failed };
    Kind kind { Kind::Failed };
    Rung rung;
    // The client the rung came from.
    std::string client;
    std::string title;
    double length { 0 };
    int64_t expiresAt { 0 };
    // Rungs stepped past since the resolve.
    int steps { 0 };
    // For the log.
    std::string why;
};

class Resolver {
public:
    using Log = std::function<void(const std::string&)>;
    // clock is seconds on any steady clock.
    Resolver(Http&, std::function<int64_t()> clock, Log = nullptr);

    // The first rung that plays for videoId, walking the clients from the first.
    Result resolve(const std::string& videoId);
    // The rung after the one that failed to start, asking the next client once this one's rungs
    // run out. A refresh instead when the urls are due.
    Result step(const std::string& why);
    // The same rung with fresh urls from the same client.
    Result refresh();
    // The rung it's on, for a replay of the same video.
    Result again();
    bool refreshDue() const;
    // Asked between HTTP steps: when it says true the walk stops there and returns a Failed
    // result whose why is "canceled".
    void setAbort(std::function<bool()> abort) { m_abort = std::move(abort); }
    const std::string& videoId() const { return m_videoId; }
    bool hasVisitor() const { return !m_visitor.empty(); }

private:
    // Asks clients from m_client on until one gives a rung that plays, or a refusal.
    Result walk(Result::Kind none);
    bool ask(const Client&, Answer&);
    // From m_rung on, the first rung whose segment lists read, or false when none.
    bool settle();
    Result current();
    void mintVisitor();
    void log(const std::string&) const;
    bool aborted() const { return m_abort && m_abort(); }
    Result canceled();

    Http& m_http;
    std::function<int64_t()> m_clock;
    Log m_log;
    std::function<bool()> m_abort;
    std::string m_videoId;
    std::string m_visitor;
    size_t m_client { 0 };
    Answer m_answer;
    std::vector<Rung> m_ladder;
    size_t m_rung { 0 };
    int m_steps { 0 };
    std::string m_refused;
};

// What the page gets for a result: the script that sends its "wiiutrailer" event, and for a pair
// the three playlists to write into folder, by name, which the event's src names as file:// urls.
// serial names the files, so each answer is a new source.
struct PageAnswer {
    std::string script;
    std::vector<std::pair<std::string, std::string>> files;
};
PageAnswer answerFor(int request, const Result&, const std::string& folder, unsigned serial);

// Writes the answer's files into folder in place and adds each path to written. False when any
// file didn't write completely; that one is gone, and the files that did stay in written for the
// caller to remove.
bool writeFiles(const PageAnswer&, const std::string& folder, std::vector<std::string>& written);

// Removes the playlists a run that never got to its end left in folder, by the names answerFor
// gives them, and nothing else there.
void removeLeftovers(const std::string& folder);

} // namespace Trailer
