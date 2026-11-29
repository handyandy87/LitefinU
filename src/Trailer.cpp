#include "Trailer.h"

#include "CardFile.h"
#include "Json.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>

namespace Trailer {

namespace {

const char* const kBase = "https://youtubei.googleapis.com/youtubei/v1/";
// The key the TV app's own config carries. The call goes through without it, and the real client sends it.
const char* const kKey = "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8";
// The TV client the guide call mints the visitor id as.
const char* const kTvName = "TVHTML5";
const char* const kTvVersion = "7.20260916.14.00";
const char* const kTvId = "7";
// What the walk reads off a player answer. A client that refuses the mask is asked again whole.
const char* const kMask = "streamingData,videoDetails,playabilityStatus";
// The end of the video stream the deep read asks for.
constexpr uint64_t kDeepRead = 4096;

// The rungs the console plays, best first. Each pair's video goes with the first audio itag here
// the answer has.
const int kPairVideo[] = { 136, 135, 134 };
const int kPairAudio[] = { 140, 139 };
constexpr int kMostWidth = 1280;
constexpr int kMostHeight = 720;
constexpr int kMostFps = 30;

std::string url(const char* path)
{
    return std::string(kBase) + path + "?key=" + kKey + "&prettyPrint=false";
}

std::string context(const char* name, const char* version, const std::string& visitor)
{
    std::string out = "{\"context\":{\"client\":{\"clientName\":\"";
    out += name;
    out += "\",\"clientVersion\":\"";
    out += version;
    out += "\",\"hl\":\"en\",\"gl\":\"US\"";
    if (!visitor.empty()) {
        out += ",\"visitorData\":";
        App::jsonAppendString(out, visitor);
    }
    out += "}}";
    return out;
}

std::vector<std::string> headers(const char* id, const char* version, bool mask)
{
    std::vector<std::string> out {
        "Content-Type: application/json",
        "Origin: https://www.youtube.com",
        std::string("X-YouTube-Client-Name: ") + id,
        std::string("X-YouTube-Client-Version: ") + version,
    };
    if (mask)
        out.push_back(std::string("X-Goog-FieldMask: ") + kMask);
    return out;
}

Range rangeOf(const App::JsonValue& value)
{
    Range range;
    if (!value.isObject())
        return range;
    range.start = static_cast<uint64_t>(std::max<int64_t>(0, value["start"].integer()));
    range.end = static_cast<uint64_t>(std::max<int64_t>(0, value["end"].integer()));
    return range;
}

// A format's audio track is the default one and not the drc copy, which goes after the plain one.
int trackRank(const App::JsonValue& format)
{
    int rank = 0;
    const auto& track = format["audioTrack"];
    if (track.isObject() && !track["audioIsDefault"].boolean(false))
        rank += 2;
    if (format["isDrc"].boolean(false))
        rank += 1;
    return rank;
}

void readFormats(const App::JsonValue& list, std::vector<Format>& out)
{
    std::vector<int> ranks;
    for (auto& item : list.items()) {
        if (!item.isObject() || !item["url"].isString())
            continue;
        Format format;
        format.itag = static_cast<int>(item["itag"].integer());
        format.url = item["url"].string();
        format.mime = item["mimeType"].string();
        format.width = static_cast<int>(item["width"].integer());
        format.height = static_cast<int>(item["height"].integer());
        format.fps = static_cast<int>(item["fps"].integer());
        format.bitrate = static_cast<int>(item["bitrate"].integer());
        format.contentLength = static_cast<uint64_t>(std::max<int64_t>(0, item["contentLength"].integer()));
        format.init = rangeOf(item["initRange"]);
        format.index = rangeOf(item["indexRange"]);
        int rank = trackRank(item);
        // One format per itag: a dubbed video lists every track under the same one.
        auto same = std::find_if(out.begin(), out.end(), [&](const Format& f) { return f.itag == format.itag; });
        if (same == out.end()) {
            out.push_back(format);
            ranks.push_back(rank);
        } else if (rank < ranks[same - out.begin()]) {
            ranks[same - out.begin()] = rank;
            *same = format;
        }
    }
}

const Format* find(const std::vector<Format>& list, int itag)
{
    for (auto& format : list) {
        if (format.itag == itag)
            return &format;
    }
    return nullptr;
}

bool fits(const Format& format)
{
    return format.width <= kMostWidth && format.height <= kMostHeight && format.fps <= kMostFps;
}

bool contains(const std::string& text, const char* part)
{
    std::string lower(text);
    std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) { return static_cast<char>(tolower(c)); });
    return lower.find(part) != std::string::npos;
}

uint32_t be32(const std::string& bytes, size_t at)
{
    auto byte = [&](size_t i) { return static_cast<uint32_t>(static_cast<unsigned char>(bytes[at + i])); };
    return byte(0) << 24 | byte(1) << 16 | byte(2) << 8 | byte(3);
}

std::string number(double value)
{
    char text[32];
    snprintf(text, sizeof(text), "%.3f", value);
    return text;
}

std::string byteRange(uint64_t length, uint64_t offset)
{
    return std::to_string(length) + "@" + std::to_string(offset);
}

void appendField(std::string& out, const char* name, const std::string& value)
{
    out += ",\"";
    out += name;
    out += "\":";
    App::jsonAppendString(out, value);
}

void appendNumber(std::string& out, const char* name, double value)
{
    char text[32];
    snprintf(text, sizeof(text), "%.0f", value);
    out += ",\"";
    out += name;
    out += "\":";
    out += text;
}

std::string event(const std::string& detail)
{
    return "window.dispatchEvent(new CustomEvent('wiiutrailer',{detail:" + detail + "}))";
}

std::string error(int request, bool refused)
{
    std::string detail = "{\"request\":" + std::to_string(request) + ",\"type\":\"error\"";
    appendField(detail, "message", kCantPlay);
    detail += std::string(",\"refused\":") + (refused ? "true" : "false") + "}";
    return event(detail);
}

} // namespace

std::string Format::codecs() const
{
    size_t at = mime.find("codecs=\"");
    if (at == std::string::npos)
        return { };
    at += 8;
    size_t end = mime.find('"', at);
    return mime.substr(at, end == std::string::npos ? std::string::npos : end - at);
}

bool Format::avc() const
{
    return mime.rfind("video/mp4", 0) == 0 && codecs().rfind("avc1", 0) == 0;
}

bool Format::aac() const
{
    return mime.rfind("audio/mp4", 0) == 0 && codecs().rfind("mp4a.40", 0) == 0;
}

bool parsePlayer(const std::string& json, int64_t now, Answer& answer)
{
    App::JsonValue root;
    if (!App::parseJson(json, root) || !root.isObject())
        return false;
    answer = Answer();
    const auto& status = root["playabilityStatus"];
    answer.status = status["status"].string();
    answer.reason = status["reason"].string();
    const auto& details = root["videoDetails"];
    answer.title = details["title"].string();
    answer.length = static_cast<double>(details["lengthSeconds"].integer());
    answer.live = details["isLive"].boolean(false) || (details["isLiveContent"].boolean(false) && !answer.length);
    const auto& streams = root["streamingData"];
    readFormats(streams["formats"], answer.muxed);
    readFormats(streams["adaptiveFormats"], answer.adaptive);
    // Only the relative time, since the console's clock and YouTube's needn't agree.
    int64_t expires = streams["expiresInSeconds"].integer();
    if (expires > 0)
        answer.expiresAt = now + expires;
    return true;
}

std::string visitorOf(const std::string& json)
{
    App::JsonValue root;
    if (!App::parseJson(json, root))
        return { };
    return root["responseContext"]["visitorData"].string();
}

const std::vector<Client>& clients()
{
    static const std::vector<Client> list {
        { "VISIONOS", "1.02", "101", false },
        { "ANDROID", "20.10.38", "3", true },
    };
    return list;
}

Verdict verdict(const Answer& answer)
{
    const auto& status = answer.status;
    if (status == "OK")
        return Verdict::Playable;
    if (status == "AGE_CHECK_REQUIRED" || status == "AGE_VERIFICATION_REQUIRED" || status == "CONTENT_CHECK_REQUIRED"
        || status == "ERROR")
        return Verdict::Refused;
    if (contains(answer.reason, "confirm your age") || contains(answer.reason, "inappropriate")
        || contains(answer.reason, "private") || contains(answer.reason, "removed"))
        return Verdict::Refused;
    return Verdict::TryNext;
}

std::vector<Segment> parseSidx(const std::string& bytes, uint64_t indexStart)
{
    std::vector<Segment> out;
    if (bytes.size() < 32 || bytes.compare(4, 4, "sidx"))
        return out;
    uint32_t size = be32(bytes, 0);
    if (size > bytes.size() || size < 32)
        return out;
    unsigned version = static_cast<unsigned char>(bytes[8]);
    uint32_t timescale = be32(bytes, 16);
    size_t at = 20;
    uint64_t first = 0;
    if (!version) {
        first = be32(bytes, at + 4);
        at += 8;
    } else {
        if (size < 40)
            return out;
        first = static_cast<uint64_t>(be32(bytes, at + 8)) << 32 | be32(bytes, at + 12);
        at += 16;
    }
    unsigned count = static_cast<unsigned>(static_cast<unsigned char>(bytes[at + 2])) << 8 | static_cast<unsigned char>(bytes[at + 3]);
    at += 4;
    if (!timescale || !count || at + 12ull * count > size)
        return out;
    uint64_t offset = indexStart + size + first;
    for (unsigned i = 0; i < count; ++i, at += 12) {
        uint32_t word = be32(bytes, at);
        // A reference to another sidx, which YouTube's single-level index never has.
        if (word >> 31)
            return { };
        Segment segment;
        segment.offset = offset;
        segment.length = word & 0x7fffffff;
        segment.seconds = static_cast<double>(be32(bytes, at + 4)) / timescale;
        offset += segment.length;
        out.push_back(segment);
    }
    return out;
}

std::vector<Rung> ladder(const Answer& answer, bool withPairs)
{
    std::vector<Rung> out;
    auto muxedRung = [&](int itag) {
        const Format* format = find(answer.muxed, itag);
        if (format && format->avc() && fits(*format)) {
            Rung rung;
            rung.name = std::to_string(itag);
            rung.video = *format;
            out.push_back(rung);
        }
    };
    muxedRung(22);
    const Format* audio = nullptr;
    for (int itag : kPairAudio) {
        const Format* format = find(answer.adaptive, itag);
        if (format && format->aac() && format->init.valid() && format->index.valid()) {
            audio = format;
            break;
        }
    }
    for (int itag : kPairVideo) {
        const Format* video = withPairs && audio ? find(answer.adaptive, itag) : nullptr;
        if (!video || !video->avc() || !fits(*video) || !video->init.valid() || !video->index.valid())
            continue;
        Rung rung;
        rung.name = std::to_string(itag) + "+" + std::to_string(audio->itag);
        rung.video = *video;
        rung.audio = *audio;
        out.push_back(rung);
    }
    muxedRung(18);
    return out;
}

std::string masterPlaylist(const Rung& rung, const std::string& videoUrl, const std::string& audioUrl)
{
    std::string out = "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-INDEPENDENT-SEGMENTS\n";
    out += "#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"audio\",NAME=\"Audio\",DEFAULT=YES,AUTOSELECT=YES,URI=\"" + audioUrl + "\"\n";
    out += "#EXT-X-STREAM-INF:BANDWIDTH=" + std::to_string(std::max(1, rung.video.bitrate + rung.audio.bitrate));
    out += ",CODECS=\"" + rung.video.codecs() + "," + rung.audio.codecs() + "\"";
    if (rung.video.width && rung.video.height)
        out += ",RESOLUTION=" + std::to_string(rung.video.width) + "x" + std::to_string(rung.video.height);
    if (rung.video.fps)
        out += ",FRAME-RATE=" + std::to_string(rung.video.fps);
    out += ",AUDIO=\"audio\"\n" + videoUrl + "\n";
    return out;
}

std::string mediaPlaylist(const Format& format, const std::vector<Segment>& segments)
{
    double longest = 1;
    for (auto& segment : segments)
        longest = std::max(longest, segment.seconds);
    std::string out = "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:" + std::to_string(static_cast<int>(std::ceil(longest)));
    out += "\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-PLAYLIST-TYPE:VOD\n";
    out += "#EXT-X-MAP:URI=\"" + format.url + "\",BYTERANGE=\"" + byteRange(format.init.length(), format.init.start) + "\"\n";
    for (auto& segment : segments) {
        out += "#EXTINF:" + number(segment.seconds) + ",\n";
        out += "#EXT-X-BYTERANGE:" + byteRange(segment.length, segment.offset) + "\n";
        out += format.url + "\n";
    }
    out += "#EXT-X-ENDLIST\n";
    return out;
}

Resolver::Resolver(Http& http, std::function<int64_t()> clock, Log log)
    : m_http(http)
    , m_clock(std::move(clock))
    , m_log(std::move(log))
{
}

void Resolver::log(const std::string& line) const
{
    if (m_log)
        m_log(line);
}

void Resolver::mintVisitor()
{
    // Bare: no id goes out, so YouTube mints one that was never beside an account.
    Reply reply = m_http.post(url("guide"), headers(kTvId, kTvVersion, false), context(kTvName, kTvVersion, { }) + "}");
    m_visitor = reply.ok() ? visitorOf(reply.body) : std::string();
    log("trailer: visitor id " + std::string(m_visitor.empty() ? "none" : "minted") + ", guide answered " + std::to_string(reply.status));
}

bool Resolver::ask(const Client& client, Answer& answer, int& status)
{
    std::string body = context(client.name, client.version, m_visitor);
    body += ",\"videoId\":";
    App::jsonAppendString(body, m_videoId);
    body += ",\"contentCheckOk\":true,\"racyCheckOk\":true}";
    Reply reply = m_http.post(url("player"), headers(client.id, client.version, true), body);
    if (reply.status == 400)
        reply = m_http.post(url("player"), headers(client.id, client.version, false), body);
    status = reply.status;
    bool parsed = reply.ok() && parsePlayer(reply.body, m_clock(), answer);
    log("trailer: " + std::string(client.name) + " " + client.version + " visitor=" + (m_visitor.empty() ? "no" : "yes")
        + " answered " + std::to_string(reply.status)
        + (parsed ? " " + (answer.status.empty() ? std::string("no status") : answer.status) + ", " + std::to_string(answer.muxed.size())
                    + " muxed, " + std::to_string(answer.adaptive.size()) + " adaptive"
                  : std::string()));
    return parsed;
}

bool Resolver::settle()
{
    for (; m_rung < m_ladder.size(); ++m_rung, ++m_steps) {
        Rung& rung = m_ladder[m_rung];
        if (rung.muxed())
            return true;
        if (aborted())
            return false;
        Reply video = m_http.getRange(rung.video.url, rung.video.index.start, rung.video.index.length());
        Reply audio = video.ok() ? m_http.getRange(rung.audio.url, rung.audio.index.start, rung.audio.index.length()) : Reply();
        rung.videoSegments = video.ok() ? parseSidx(video.body, rung.video.index.start) : std::vector<Segment>();
        rung.audioSegments = audio.ok() ? parseSidx(audio.body, rung.audio.index.start) : std::vector<Segment>();
        if (!rung.videoSegments.empty() && !rung.audioSegments.empty())
            return true;
        log("trailer: " + rung.name + " has no segment index, video " + std::to_string(video.status) + " audio "
            + std::to_string(audio.status) + ", next rung");
    }
    return false;
}

Result Resolver::current()
{
    Result result;
    result.kind = Result::Kind::Play;
    result.rung = m_ladder[m_rung];
    result.client = clients()[m_client].name;
    result.title = m_answer.title;
    result.length = m_answer.length;
    result.expiresAt = m_answer.expiresAt;
    result.steps = m_steps;
    int64_t left = m_answer.expiresAt ? m_answer.expiresAt - m_clock() : 0;
    log("trailer: play " + m_videoId + " itag " + result.rung.name + " from " + result.client + ", steps " + std::to_string(m_steps)
        + ", urls good for " + std::to_string(left) + " s");
    return result;
}

Result Resolver::canceled()
{
    Result result;
    result.kind = Result::Kind::Failed;
    result.why = "canceled";
    log("trailer: " + m_videoId + " canceled");
    return result;
}

Result Resolver::walk(Result::Kind none)
{
    for (; m_client < clients().size(); ++m_client) {
        if (aborted())
            return canceled();
        const Client& client = clients()[m_client];
        Answer answer;
        int status = 0;
        if (!ask(client, answer, status))
            continue;
        if (aborted())
            return canceled();
        Verdict said = verdict(answer);
        if (said == Verdict::Refused || answer.live) {
            Result result;
            result.kind = Result::Kind::Refused;
            result.why = std::string(client.name) + " " + (answer.live ? std::string("live") : answer.status);
            log("trailer: refused " + m_videoId + " by " + result.why);
            m_client = clients().size();
            return result;
        }
        if (said == Verdict::TryNext)
            continue;
        std::vector<Rung> rungs = ladder(answer, true);
        bool pairs = std::any_of(rungs.begin(), rungs.end(), [](const Rung& r) { return !r.muxed(); });
        if (client.probe && pairs && answer.length >= kWindowSeconds) {
            const Format& video = std::find_if(rungs.begin(), rungs.end(), [](const Rung& r) { return !r.muxed(); })->video;
            uint64_t from = video.contentLength > kDeepRead ? video.contentLength - kDeepRead : 0;
            Reply read = m_http.getRange(video.url, from, kDeepRead);
            log("trailer: " + std::string(client.name) + " deep read answered " + std::to_string(read.status)
                + (read.ok() ? ", pairs kept" : ", pairs off"));
            if (!read.ok())
                rungs = ladder(answer, false);
            if (aborted())
                return canceled();
        }
        m_answer = answer;
        m_ladder = rungs;
        m_rung = 0;
        if (!m_ladder.empty() && settle())
            return current();
        if (aborted())
            return canceled();
        if (aborted())
            return canceled();
        log("trailer: nothing from " + std::string(client.name) + " the console plays");
    }
    if (aborted())
        return canceled();
    Result result;
    result.kind = none;
    result.why = "no client gave a stream the console plays";
    log("trailer: " + m_videoId + " failed: " + result.why);
    return result;
}

Result Resolver::resolve(const std::string& videoId)
{
    m_videoId = videoId;
    m_client = 0;
    m_rung = 0;
    m_steps = 0;
    m_ladder.clear();
    m_answer = Answer();
    log("trailer: resolve " + videoId);
    if (m_visitor.empty())
        mintVisitor();
    if (aborted())
        return canceled();
    return walk(Result::Kind::Failed);
}

Result Resolver::again()
{
    if (m_client >= clients().size() || m_rung >= m_ladder.size())
        return resolve(m_videoId);
    log("trailer: again " + m_videoId);
    return current();
}

bool Resolver::refreshDue() const
{
    return m_answer.expiresAt && m_clock() >= m_answer.expiresAt - kRefreshMargin;
}

Result Resolver::step(const std::string& why)
{
    if (m_client >= clients().size() || m_ladder.empty())
        return walk(Result::Kind::Failed);
    log("trailer: itag " + m_ladder[m_rung].name + " didn't start (" + why + "), stepping down");
    if (refreshDue())
        return refresh();
    ++m_rung;
    ++m_steps;
    if (m_rung < m_ladder.size() && settle())
        return current();
    ++m_client;
    return walk(Result::Kind::Failed);
}

Result Resolver::refresh()
{
    if (m_client >= clients().size() || m_ladder.empty())
        return walk(Result::Kind::Failed);
    std::string name = m_ladder[m_rung].name;
    size_t was = m_rung;
    const Client& client = clients()[m_client];
    log("trailer: refresh " + m_videoId + " itag " + name + " from " + client.name);
    Answer answer;
    int status = 0;
    if (!ask(client, answer, status) || verdict(answer) != Verdict::Playable) {
        ++m_client;
        return walk(Result::Kind::Failed);
    }
    std::vector<Rung> rungs = ladder(answer, true);
    // A pair that was dropped by the deep read stays dropped.
    bool pairs = std::any_of(m_ladder.begin(), m_ladder.end(), [](const Rung& r) { return !r.muxed(); });
    if (!pairs)
        rungs = ladder(answer, false);
    auto same = std::find_if(rungs.begin(), rungs.end(), [&](const Rung& r) { return r.name == name; });
    m_answer = answer;
    m_ladder = rungs;
    m_rung = same != rungs.end() ? static_cast<size_t>(same - rungs.begin()) : std::min(was, rungs.size());
    if (m_rung < m_ladder.size() && settle())
        return current();
    ++m_client;
    return walk(Result::Kind::Failed);
}

PageAnswer answerFor(int request, const Result& result, const std::string& folder, unsigned serial)
{
    PageAnswer answer;
    if (result.kind != Result::Kind::Play) {
        answer.script = error(request, result.kind == Result::Kind::Refused);
        return answer;
    }
    const Rung& rung = result.rung;
    std::string src = rung.video.url;
    if (!rung.muxed()) {
        std::string stem = "trailer-" + std::to_string(serial);
        std::string base = "file://" + folder + "/" + stem;
        answer.files.push_back({ stem + ".m3u8", masterPlaylist(rung, base + "-video.m3u8", base + "-audio.m3u8") });
        answer.files.push_back({ stem + "-video.m3u8", mediaPlaylist(rung.video, rung.videoSegments) });
        answer.files.push_back({ stem + "-audio.m3u8", mediaPlaylist(rung.audio, rung.audioSegments) });
        src = base + ".m3u8";
    }
    std::string detail = "{\"request\":" + std::to_string(request) + ",\"type\":\"play\"";
    appendField(detail, "src", src);
    appendField(detail, "kind", rung.muxed() ? "mp4" : "hls");
    appendField(detail, "itag", rung.name);
    appendField(detail, "client", result.client);
    appendField(detail, "title", result.title);
    appendNumber(detail, "length", result.length);
    appendNumber(detail, "steps", result.steps);
    detail += "}";
    answer.script = event(detail);
    return answer;
}

bool writeFiles(const PageAnswer& answer, const std::string& folder, std::vector<std::string>& written)
{
    bool all = true;
    for (auto& file : answer.files) {
        std::string path = folder + "/" + file.first;
        if (!Present::writeFile(path, file.second)) {
            all = false;
            continue;
        }
        written.push_back(path);
    }
    return all;
}

std::string videoIdOf(const std::string& text)
{
    auto valid = [](const std::string& id) {
        return id.size() == 11 && std::all_of(id.begin(), id.end(), [](char c) { return isalnum(static_cast<unsigned char>(c)) || c == '-' || c == '_'; });
    };
    if (valid(text))
        return text;
    for (const char* mark : { "?v=", "&v=", "youtu.be/", "/embed/", "/shorts/", "/v/" }) {
        size_t at = text.find(mark);
        if (at == std::string::npos)
            continue;
        std::string id = text.substr(at + strlen(mark), 11);
        if (valid(id))
            return id;
    }
    return { };
}

} // namespace Trailer
