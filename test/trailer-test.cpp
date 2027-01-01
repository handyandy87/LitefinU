// Trailer.h's walk on the Mac against recorded answer shapes with made-up ids: the ladder, the
// stepping with made-up failures, the deep read, the expiry refresh and the refusals. No network.
#include "Trailer.h"

#include <cstdio>
#include <cstdlib>
#include <sys/stat.h>
#include <unistd.h>
#include <fstream>
#include <functional>
#include <map>
#include <sstream>
#include <string>
#include <vector>

static int failures = 0;

static void check(const char* what, bool ok, const std::string& got = { })
{
    printf("%s %s%s%s\n", ok ? "pass" : "FAIL", what, ok || got.empty() ? "" : ": ", ok ? "" : got.c_str());
    if (!ok)
        ++failures;
}

static std::string fixture(const char* name)
{
    std::ifstream file(std::string(FIXTURES) + "/" + name);
    std::stringstream text;
    text << file.rdbuf();
    return text.str();
}

static std::string readAll(const std::string& path)
{
    std::ifstream file(path, std::ios::binary);
    std::stringstream text;
    text << file.rdbuf();
    return text.str();
}

static void put32(std::string& out, uint32_t value)
{
    for (int shift = 24; shift >= 0; shift -= 8)
        out += static_cast<char>((value >> shift) & 0xff);
}

// A version 0 sidx with count references of size bytes and 5 s each at a 90 kHz timescale.
static std::string sidx(unsigned count, uint32_t size)
{
    std::string box;
    uint32_t length = 32 + 12 * count;
    put32(box, length);
    box += "sidx";
    put32(box, 0);
    put32(box, 1);
    put32(box, 90000);
    put32(box, 0);
    put32(box, 0);
    box += '\0';
    box += '\0';
    box += static_cast<char>(count >> 8);
    box += static_cast<char>(count & 0xff);
    for (unsigned i = 0; i < count; ++i) {
        put32(box, size);
        put32(box, 450000);
        put32(box, 0x90000000);
    }
    return box;
}

struct Call {
    std::string url;
    std::string client;
    std::string body;
    bool masked { false };
    uint64_t offset { 0 };
};

class FakeHttp final : public Trailer::Http {
public:
    // Answers by the client name header, the guide by the TV one.
    std::map<std::string, std::vector<Trailer::Reply>> players;
    Trailer::Reply guide { 200, fixture("guide.json"), { } };
    // getRange status by itag, 206 when unset.
    std::map<int, int> ranges;
    int deepRead { 206 };
    bool refuseMask { false };
    std::vector<Call> calls;
    // Runs after each call is recorded, for a cancel that lands mid-walk.
    std::function<void()> onCall;

    Trailer::Reply post(const std::string& url, const std::vector<std::string>& headers, const std::string& body) override
    {
        Call call { url, { }, body };
        for (auto& line : headers) {
            if (line.rfind("X-YouTube-Client-Name: ", 0) == 0)
                call.client = line.substr(23);
            if (line.rfind("X-Goog-FieldMask", 0) == 0)
                call.masked = true;
        }
        calls.push_back(call);
        if (onCall)
            onCall();
        if (url.find("/guide?") != std::string::npos)
            return guide;
        if (refuseMask && call.masked)
            return { 400, "{}", { } };
        auto& list = players[call.client];
        if (list.empty())
            return { 0, { }, "no answer" };
        Trailer::Reply reply = list.front();
        if (list.size() > 1)
            list.erase(list.begin());
        return reply;
    }

    Trailer::Reply getRange(const std::string& url, uint64_t offset, uint64_t length) override
    {
        calls.push_back({ url, "range", { }, false, offset });
        if (onCall)
            onCall();
        int itag = atoi(url.c_str() + url.find("itag=") + 5);
        bool deep = length == 4096;
        int status = deep ? deepRead : ranges.count(itag) ? ranges[itag] : 206;
        if (status != 206)
            return { status, { }, { } };
        if (deep)
            return { 206, std::string(4096, 'x'), { } };
        return { 206, sidx(30, itag < 139 || itag > 140 ? 500000 : 80000), { } };
    }

    int playerCalls(const char* client = nullptr) const
    {
        int count = 0;
        for (auto& call : calls) {
            if (call.url.find("/player?") != std::string::npos && (!client || call.client == client))
                ++count;
        }
        return count;
    }
};

static const int64_t kNow = 1789978400;

struct Walk {
    FakeHttp http;
    int64_t now { kNow };
    std::vector<std::string> lines;
    Trailer::Resolver resolver { http, [this] { return now; }, [this](const std::string& line) { lines.push_back(line); } };
    std::string log() const
    {
        std::string out;
        for (auto& line : lines)
            out += line + "\n";
        return out;
    }
};

static Trailer::Reply answer(const char* name)
{
    return { 200, fixture(name), { } };
}

int main()
{
    {
        Trailer::Answer parsed;
        bool ok = Trailer::parsePlayer(fixture("visionos-ok.json"), kNow, parsed);
        check("a VISIONOS answer reads", ok && parsed.status == "OK" && parsed.title == "Made Up Movie Trailer" && parsed.length == 150);
        check("expiresInSeconds sets the expiry", parsed.expiresAt == kNow + 21540, std::to_string(parsed.expiresAt - kNow));
        check("a dubbed itag is one format, the default track", parsed.adaptive.size() == 10 && parsed.adaptive[8].contentLength == 2400000);
        auto rungs = Trailer::ladder(parsed, true);
        std::string names;
        for (auto& rung : rungs)
            names += rung.name + " ";
        check("VISIONOS's ladder is the H.264 pairs to 720p30, no 1080p, 60 fps, VP9, AV1 or Opus", names == "136+140 135+140 134+140 ", names);
        Trailer::Answer android;
        Trailer::parsePlayer(fixture("android-ok.json"), kNow, android);
        names.clear();
        for (auto& rung : Trailer::ladder(android, true))
            names += rung.name + " ";
        check("ANDROID's ladder ends with 18", names == "136+140 135+140 134+140 18 ", names);
        auto muxed = Trailer::ladder(android, false);
        check("without pairs only 18 is left", muxed.size() == 1 && muxed[0].name == "18" && muxed[0].muxed());
    }

    {
        auto segments = Trailer::parseSidx(sidx(3, 1000), 740);
        check("a sidx gives segments after the box", segments.size() == 3 && segments[0].offset == 740 + 68 && segments[0].length == 1000
            && segments[2].offset == 740 + 68 + 2000 && segments[1].seconds == 5);
        check("bytes that aren't a sidx give none", Trailer::parseSidx(std::string(64, 'x'), 0).empty());
        check("a cut sidx gives none", Trailer::parseSidx(sidx(3, 1000).substr(0, 40), 0).empty());
    }

    {
        Walk walk;
        walk.http.players["101"] = { answer("visionos-ok.json") };
        auto result = walk.resolver.resolve("madeupid001");
        check("a resolve plays VISIONOS's 136+140", result.kind == Trailer::Result::Kind::Play && result.rung.name == "136+140" && result.client == "VISIONOS"
            && result.steps == 0, result.rung.name);
        check("the guide call went out bare", walk.http.calls[0].url.find("/guide?") != std::string::npos
            && walk.http.calls[0].body.find("visitorData") == std::string::npos && walk.http.calls[0].client == "7");
        check("VISIONOS asked with the minted id and the mask", walk.http.calls[1].body.find("\"visitorData\":\"MADEUPVISITOR0000000000\"") != std::string::npos
            && walk.http.calls[1].masked && walk.http.calls[1].body.find("\"videoId\":\"madeupid001\"") != std::string::npos);
        check("the rung has both segment lists", result.rung.videoSegments.size() == 30 && result.rung.audioSegments.size() == 30);
        std::string log = walk.log();
        check("no log line has the visitor id or a url", log.find("MADEUPVISITOR") == std::string::npos && log.find("googlevideo") == std::string::npos
            && log.find("http") == std::string::npos, log);
        check("the log names the client, the itag and the steps", log.find("trailer: VISIONOS 1.02 visitor=yes answered 200 OK, 0 muxed, 10 adaptive") != std::string::npos
            && log.find("trailer: play madeupid001 itag 136+140 from VISIONOS, steps 0, urls good for 21540 s") != std::string::npos, log);

        std::string master = Trailer::masterPlaylist(result.rung, "file:///v.m3u8", "file:///a.m3u8");
        check("the master names the audio rendition and both codecs", master.find("TYPE=AUDIO,GROUP-ID=\"audio\"") != std::string::npos
            && master.find("URI=\"file:///a.m3u8\"") != std::string::npos && master.find("CODECS=\"avc1.4d401f,mp4a.40.2\"") != std::string::npos
            && master.find("RESOLUTION=1280x720") != std::string::npos && master.find("\nfile:///v.m3u8\n") != std::string::npos, master);
        std::string media = Trailer::mediaPlaylist(result.rung.video, result.rung.videoSegments);
        check("the media playlist is fMP4 by byte range", media.find("#EXT-X-MAP:URI=\"https://rr1---sn-madeup.googlevideo.com/videoplayback?expire=1790000000&ei=madeup&id=o-madeup&itag=136&source=youtube\",BYTERANGE=\"740@0\"") != std::string::npos
            && media.find("#EXT-X-BYTERANGE:500000@1132\n") != std::string::npos && media.find("#EXTINF:5.000,") != std::string::npos
            && media.find("#EXT-X-TARGETDURATION:5\n") != std::string::npos && media.find("#EXT-X-ENDLIST") != std::string::npos);

        auto stepped = walk.resolver.step("decode error");
        check("a failed start steps to 135+140 without a new player call", stepped.rung.name == "135+140" && stepped.steps == 1
            && walk.http.playerCalls() == 1, stepped.rung.name);
        stepped = walk.resolver.step("decode error");
        check("then 134+140", stepped.rung.name == "134+140" && stepped.steps == 2);

        walk.http.players["3"] = { answer("android-ok.json") };
        walk.http.deepRead = 403;
        stepped = walk.resolver.step("decode error");
        check("past VISIONOS's last rung the walk asks ANDROID, not VISIONOS again", walk.http.playerCalls("101") == 1 && walk.http.playerCalls("3") == 1);
        check("ANDROID's failed deep read leaves 18", stepped.kind == Trailer::Result::Kind::Play && stepped.rung.name == "18" && stepped.client == "ANDROID"
            && stepped.steps == 3, stepped.rung.name);
        check("the deep read is logged", walk.log().find("trailer: ANDROID deep read answered 403, pairs off") != std::string::npos);
        stepped = walk.resolver.step("network");
        check("past the last rung of the last client it fails, once", stepped.kind == Trailer::Result::Kind::Failed && walk.http.playerCalls() == 2);
        stepped = walk.resolver.step("network");
        check("a step after the end asks nobody", stepped.kind == Trailer::Result::Kind::Failed && walk.http.playerCalls() == 2);
    }

    {
        Walk walk;
        walk.http.players["101"] = { answer("bot.json") };
        walk.http.players["3"] = { answer("android-ok.json") };
        auto result = walk.resolver.resolve("madeupid001");
        check("a bot check on VISIONOS goes on to ANDROID, whose good deep read keeps 136+140", result.client == "ANDROID" && result.rung.name == "136+140", result.rung.name);
    }

    {
        Walk walk;
        walk.http.players["101"] = { answer("visionos-ok.json") };
        walk.http.ranges[136] = 403;
        auto result = walk.resolver.resolve("madeupid001");
        check("a rung whose index won't read is stepped past at once", result.rung.name == "135+140" && result.steps == 1, result.rung.name);
    }

    {
        Walk walk;
        Trailer::Reply later = answer("visionos-ok.json");
        for (size_t at = later.body.find("expire=1790000000"); at != std::string::npos; at = later.body.find("expire=1790000000"))
            later.body.replace(at, 17, "expire=1790030000");
        walk.http.players["101"] = { answer("visionos-ok.json"), later };
        walk.resolver.resolve("madeupid001");
        walk.resolver.step("decode error");
        check("no refresh while the urls have hours left", !walk.resolver.refreshDue());
        walk.now = kNow + 21540 - 200;
        check("a refresh is due inside the margin", walk.resolver.refreshDue());
        auto refreshed = walk.resolver.step("HTTP 403");
        check("a failure with the urls due refreshes and keeps the rung", refreshed.kind == Trailer::Result::Kind::Play && refreshed.rung.name == "135+140"
            && walk.http.playerCalls("101") == 2 && refreshed.expiresAt == walk.now + 21540, refreshed.rung.name);
        check("the refresh is logged", walk.log().find("trailer: refresh madeupid001 itag 135+140 from VISIONOS") != std::string::npos);
    }

    {
        Walk walk;
        walk.http.players["101"] = { answer("age.json") };
        walk.http.players["3"] = { answer("android-ok.json") };
        auto result = walk.resolver.resolve("madeupid001");
        check("an age-restricted video is refused and ANDROID isn't asked", result.kind == Trailer::Result::Kind::Refused && walk.http.playerCalls("3") == 0);
        result = walk.resolver.step("anything");
        check("a step after a refusal asks nobody", result.kind != Trailer::Result::Kind::Play && walk.http.playerCalls() == 1);
    }

    {
        Walk walk;
        walk.http.players["101"] = { answer("embed.json") };
        walk.http.players["3"] = { answer("embed.json") };
        auto result = walk.resolver.resolve("madeupid001");
        check("an embed refusal from both clients fails after two calls", result.kind == Trailer::Result::Kind::Failed && walk.http.playerCalls() == 2);
    }

    {
        Walk walk;
        walk.http.refuseMask = true;
        walk.http.players["101"] = { answer("visionos-ok.json") };
        auto result = walk.resolver.resolve("madeupid001");
        check("a 400 over the mask is asked again whole", result.rung.name == "136+140" && walk.http.playerCalls("101") == 2 && !walk.http.calls[2].masked);
    }

    {
        Walk walk;
        walk.http.guide = { 503, { }, { } };
        walk.http.players["101"] = { answer("bot.json") };
        walk.http.players["3"] = { answer("android-ok.json") };
        auto result = walk.resolver.resolve("madeupid001");
        check("with no visitor id VISIONOS asks without one and ANDROID plays", result.client == "ANDROID"
            && walk.http.calls[1].body.find("visitorData") == std::string::npos && !walk.resolver.hasVisitor());
    }

    {
        Walk walk;
        walk.http.players["101"] = { answer("visionos-ok.json") };
        auto result = walk.resolver.resolve("madeupid001");
        auto again = walk.resolver.again();
        check("a replay of the same video keeps its rung and asks nobody", again.rung.name == "136+140" && walk.http.playerCalls() == 1);
        auto page = Trailer::answerFor(3, result, "/vol/external01/wiiu/litefinu/trailer", 7);
        check("a pair's answer is three playlists named by the serial", page.files.size() == 3 && page.files[0].first == "trailer-7.m3u8"
            && page.files[1].first == "trailer-7-video.m3u8" && page.files[2].first == "trailer-7-audio.m3u8"
            && page.files[0].second.find("URI=\"file:///vol/external01/wiiu/litefinu/trailer/trailer-7-audio.m3u8\"") != std::string::npos);
        check("a pair's event names the master as an hls src", page.script.rfind("window.dispatchEvent(new CustomEvent('wiiutrailer',{detail:{\"request\":3,\"type\":\"play\","
            "\"src\":\"file:///vol/external01/wiiu/litefinu/trailer/trailer-7.m3u8\",\"kind\":\"hls\",\"itag\":\"136+140\",\"client\":\"VISIONOS\","
            "\"title\":\"Made Up Movie Trailer\",\"length\":150,\"steps\":0}}))", 0) == 0, page.script);
        Trailer::Result muxed = result;
        muxed.rung = Trailer::ladder([] { Trailer::Answer a; Trailer::parsePlayer(fixture("android-ok.json"), kNow, a); return a; }(), false)[0];
        page = Trailer::answerFor(4, muxed, "/f", 8);
        check("a muxed answer is its url as an mp4 src with no files", page.files.empty() && page.script.find("\"kind\":\"mp4\",\"itag\":\"18\"") != std::string::npos
            && page.script.find("\"src\":\"https://rr1---sn-madeup.googlevideo.com/videoplayback?expire=1790000000&ei=madeup&id=o-madeup&itag=18&source=youtube\"") != std::string::npos);
        Trailer::Result refused;
        refused.kind = Trailer::Result::Kind::Refused;
        page = Trailer::answerFor(5, refused, "/f", 9);
        check("a refusal says the trailer can't be played here, refused", page.script.find("{\"request\":5,\"type\":\"error\",\"message\":\"This trailer can't be played here\",\"refused\":true}") != std::string::npos, page.script);
        Trailer::Result failed;
        page = Trailer::answerFor(6, failed, "/f", 10);
        check("a failure says the same, not refused", page.script.find("\"refused\":false}") != std::string::npos);

        // A folder that can't be written: the pair's playlists report false, so the caller answers with an error.
        auto pair = Trailer::answerFor(3, result, "/nonexistent-trailer-folder", 7);
        std::vector<std::string> written;
        check("a folder that can't be written reports the failure and keeps nothing", !Trailer::writeFiles(pair, "/nonexistent-trailer-folder", written) && written.empty());
        char folder[] = "/tmp/trailer-test-XXXXXX";
        if (mkdtemp(folder)) {
            check("a folder that can be written reports success with each path", Trailer::writeFiles(pair, folder, written) && written.size() == 3);
            bool same = written.size() == pair.files.size();
            for (size_t index = 0; same && index < written.size(); ++index)
                same = readAll(written[index]) == pair.files[index].second;
            check("each playlist holds its bytes", same);
            // Written again over longer files, as a later answer with the same names would be.
            for (auto& path : written)
                std::ofstream(path, std::ios::binary) << std::string(64 * 1024, 'x');
            written.clear();
            same = Trailer::writeFiles(pair, folder, written) && written.size() == 3;
            for (size_t index = 0; same && index < written.size(); ++index)
                same = readAll(written[index]) == pair.files[index].second;
            check("a playlist written over a longer file is cut to its own bytes", same);
            for (auto& path : written)
                unlink(path.c_str());

            // One name taken by a folder: that playlist fails, the others write and stay in written.
            std::string blocked = std::string(folder) + "/" + pair.files[1].first;
            mkdir(blocked.c_str(), 0777);
            written.clear();
            bool failed = !Trailer::writeFiles(pair, folder, written);
            check("a playlist that can't be written reports the failure and keeps the others", failed && written.size() == 2
                && written[0] == std::string(folder) + "/" + pair.files[0].first && written[1] == std::string(folder) + "/" + pair.files[2].first);
            for (auto& path : written)
                unlink(path.c_str());
            rmdir(blocked.c_str());

            // What a run that lost power leaves goes, and nothing else does.
            written.clear();
            Trailer::writeFiles(pair, folder, written);
            std::string other = std::string(folder) + "/trailer-notes.m3u8";
            std::ofstream(other) << "x";
            Trailer::removeLeftovers(folder);
            bool gone = written.size() == 3;
            for (auto& path : written)
                gone = gone && access(path.c_str(), F_OK);
            check("an earlier run's playlists are removed", gone);
            check("a file with another name stays", !access(other.c_str(), F_OK));
            unlink(other.c_str());
            rmdir(folder);
        }
    }

    {
        Walk walk;
        walk.http.players["101"] = { answer("visionos-ok.json") };
        bool abort = false;
        walk.resolver.setAbort([&] { return abort; });
        walk.http.onCall = [&] { abort = walk.http.calls.size() >= 2; };
        auto result = walk.resolver.resolve("madeupid001");
        check("a cancel mid-resolve returns canceled within one step", result.kind == Trailer::Result::Kind::Failed && result.why == "canceled"
            && walk.http.calls.size() == 2, walk.log());
        abort = false;
        walk.http.onCall = nullptr;
        walk.http.calls.clear();
        result = walk.resolver.resolve("madeupid002");
        check("the next resolve after a cancel runs through", result.kind == Trailer::Result::Kind::Play && walk.http.playerCalls() == 1, walk.log());
    }

    {
        // A step from the last rung is canceled, which leaves the resolver past the end of its ladder.
        Walk walk;
        walk.http.players["101"] = { answer("visionos-ok.json") };
        walk.http.players["3"] = { answer("android-ok.json") };
        bool abort = false;
        walk.resolver.setAbort([&] { return abort; });
        walk.resolver.resolve("madeupid001");
        walk.resolver.step("test");
        auto result = walk.resolver.step("test");
        check("two steps down is the last pair", result.rung.name == "134+140" && result.client == "VISIONOS", walk.log());
        abort = true;
        result = walk.resolver.step("test");
        check("a canceled step says so", result.why == "canceled", walk.log());
        abort = false;
        result = walk.resolver.step("test");
        check("the step after it asks the next client", result.kind == Trailer::Result::Kind::Play && result.client == "ANDROID", walk.log());
    }

    printf(failures ? "%d failed\n" : "all passed\n", failures);
    return failures ? 1 : 0;
}
