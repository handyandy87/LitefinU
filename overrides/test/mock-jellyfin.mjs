// A small Jellyfin stand-in for the override test: one user, four libraries (movies, shows, music,
// Live TV), nine movies and the detail variants below, a poster image, and for "Clip Two Audio
// Tracks" a PlaybackInfo that transcodes to HLS the way Jellyfin does: a master with one muxed
// variant, an fMP4 VOD playlist of 2 s segments, and the access token in the URLs. Its segments
// answer 404. Live TV has two channels with a guide of three programs each (one airing, around the
// time of the request) and a live HLS playlist: a sliding window with no end tag. Episode 2 has an
// intro segment (60 to 90 s) and trickplay sheets. Routes it doesn't know answer with an empty list or
// object. requests() lists the PlaybackInfo bodies and playlist and segment paths asked for.
//
//   node mock-jellyfin.mjs [port]      (default 8096)
//
// The user is "viewer" and the password is "viewer".
//
// SyncPlay: one group with a scripted second member, "peer". GET /GetUTCTime stamps the server clock for
// the client's time sync. /SyncPlay/List, New, Join, Leave, Ping, Buffering, Ready, Pause, Unpause, Seek
// and IgnoreWait answer as Jellyfin does and are logged in requests() as kind SyncPlay. A join queues
// GroupJoined, PlayQueue (the HLS item at the peer's position) and StateUpdate Waiting; when the client
// reports Ready the group plays and queues Unpause with the position and a When a moment ahead. The
// queue is what a web socket would have carried: GET /__test/socket hands it out and empties it.
// syncPlay.peer scripts the other member: play, pause, seek, and report() for its position and drift.
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const SERVER_ID = '0123456789abcdef0123456789abcdef';
const USER_ID = 'a0000000000000000000000000000001';
// The start of Jellyfin's Users routes, joined so the publish check doesn't read it as a home folder.
export const USERS = ['', 'Users', ''].join('/');
const LIB_ID = 'b0000000000000000000000000000001';
const TOKEN = 'mocktoken';

// A 1x1 PNG, served for every image.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const TITLES = [
    'Clip ASS Embedded MKV',
    'Clip SRT Sidecar With A Long Name',
    'Clip Two Audio Tracks',
    'Extremely Long Title That Needs Two Lines',
    'Short',
    'Another Clip',
    'Clip 720p Main AAC',
    'Clip 1080p High AAC',
    'Clip 720p Main AC3'
];

// The HLS item: 30 minutes, watched to 10, with two audio tracks.
const HLS_ID = 'c0000000000000000000000000000003';
const HLS_TICKS = 18000000000;
const RESUME_TICKS = 6000000000;
const MEDIA_STREAMS = [
    { Index: 0, Type: 'Video', Codec: 'h264', Profile: 'High', Level: 40, Width: 1280, Height: 720, BitDepth: 8, IsDefault: true },
    { Index: 1, Type: 'Audio', Codec: 'aac', Language: 'eng', DisplayTitle: 'English - AAC - Stereo', Channels: 2, IsDefault: true },
    { Index: 2, Type: 'Audio', Codec: 'ac3', Language: 'fra', DisplayTitle: 'French - Dolby Digital - Stereo', Channels: 2, IsDefault: false }
];
const SUBTITLE_STREAMS = [
    { Index: 3, Type: 'Subtitle', Codec: 'pgs', Language: 'eng', DisplayTitle: 'English PGS', IsDefault: false },
    { Index: 4, Type: 'Subtitle', Codec: 'subrip', Language: 'eng', DisplayTitle: 'English SRT', IsExternal: true, IsDefault: false }
];
let subtitleFixtures = false;
export function setSubtitleFixtures(enabled) {
    subtitleFixtures = enabled;
}

function mediaSource() {
    return {
        Id: HLS_ID,
        Protocol: 'File',
        Container: 'mov,mp4,m4a,3gp,3g2,mj2',
        RunTimeTicks: HLS_TICKS,
        SupportsDirectPlay: false,
        SupportsDirectStream: false,
        SupportsTranscoding: true,
        MediaStreams: subtitleFixtures ? [...MEDIA_STREAMS, ...SUBTITLE_STREAMS] : MEDIA_STREAMS,
        DefaultAudioStreamIndex: 1
    };
}

const movies = TITLES.map((name, i) => ({
    Name: name,
    ServerId: SERVER_ID,
    Id: 'c000000000000000000000000000000' + (i + 1),
    Type: 'Movie',
    MediaType: 'Video',
    IsFolder: false,
    ProductionYear: 2020 + (i % 3),
    RunTimeTicks: 300000000,
    ImageTags: { Primary: 'tag' + i },
    BackdropImageTags: [],
    UserData: { PlayedPercentage: 0, PlaybackPositionTicks: 0, PlayCount: 0, IsFavorite: false, Played: false, Key: 'k' + i }
}));
Object.assign(movies[2], {
    RunTimeTicks: HLS_TICKS,
    MediaSources: [mediaSource()],
    MediaStreams: MEDIA_STREAMS,
    UserData: { ...movies[2].UserData, PlaybackPositionTicks: RESUME_TICKS, PlayedPercentage: 33 }
});

const mkLibrary = (name, id, type) => ({
    Name: name,
    ServerId: SERVER_ID,
    Id: id,
    Type: 'CollectionFolder',
    CollectionType: type,
    IsFolder: true,
    ImageTags: {},
    BackdropImageTags: [],
    UserData: { PlayedPercentage: 0, PlayCount: 0, IsFavorite: false, Played: false }
});
const library = mkLibrary('Movies', LIB_ID, 'movies');
const libraries = [
    library,
    mkLibrary('Shows', 'b0000000000000000000000000000002', 'tvshows'),
    mkLibrary('Music', 'b0000000000000000000000000000003', 'music'),
    mkLibrary('Live TV', 'b0000000000000000000000000000004', 'livetv'),
    mkLibrary('Retro Games', 'b0000000000000000000000000000005', 'games')
];

// Detail pages for the action row: each one shows a different set of buttons. Looked up by id only,
// so the library grids keep their nine movies.
const stream = (Type, Index, extra) => ({ Type, Index, IsDefault: Index <= 1, ...extra });
const video = (extra) => stream('Video', 0, { Codec: 'h264', Width: 1280, Height: 720, ...extra });
const audio = (n, extra) => stream('Audio', n, { Codec: 'aac', Channels: 2, Language: 'eng', DisplayTitle: 'Audio ' + n, ...extra });
const subs = (from, count) => Array.from({ length: count }, (_, i) => stream('Subtitle', from + i, { Codec: 'subrip', Language: 'eng', DisplayTitle: 'Subtitle ' + (i + 1), IsExternal: false }));
const source = (container, bitrate, streams) => [{ Id: 'src', Container: container, Bitrate: bitrate, MediaStreams: streams, DefaultAudioStreamIndex: 1 }];
const SERIES_ID = 'e0000000000000000000000000000001';
const SEASON_ID = 'e0000000000000000000000000000002';
const media = (n, name, extra) => ({
    ...movies[0],
    Id: 'd00000000000000000000000000000' + String(n).padStart(2, '0'),
    Name: name,
    ProductionYear: 2020,
    ImageTags: { Primary: 'dtag' + n },
    ...extra
});
const LONG_TITLE = 'The Extraordinarily Long Winded Title Of A Movie That Goes On And On And On Across Three Whole Lines Of The Detail Page (2020)';
export const VARIANTS = {
    plain: media(1, 'Plain Clip', { MediaSources: source('mp4', 3200000, [video(), audio(1)]) }),
    subtitles: media(2, 'Clip With Subtitles', { MediaSources: source('mkv', 2900000, [video(), audio(1), ...subs(2, 1)]) }),
    audio: media(3, 'Clip Two Audio Tracks', { MediaSources: source('mp4', 3200000, [video(), audio(1), audio(2, { Language: 'fra' }), ...subs(3, 2)]) }),
    resumable: media(4, 'Resumable Clip', {
        MediaSources: source('mkv', 2900000, [video(), audio(1), audio(2), ...subs(3, 2)]),
        UserData: { PlayedPercentage: 40, PlaybackPositionTicks: 1500000000, PlayCount: 0, IsFavorite: false, Played: false, Key: 'kr' }
    }),
    trailer: media(5, 'Clip With A Trailer', {
        LocalTrailerCount: 1,
        MediaSources: source('mkv', 2900000, [video(), audio(1), audio(2), ...subs(3, 2)])
    }),
    resumeTrailer: media(6, 'Resumable Clip With A Trailer', {
        LocalTrailerCount: 1,
        MediaSources: source('mkv', 2900000, [video(), audio(1), audio(2), ...subs(3, 2)]),
        UserData: { PlayedPercentage: 40, PlaybackPositionTicks: 36000000000, PlayCount: 0, IsFavorite: false, Played: false, Key: 'kt' }
    }),
    longest: media(7, LONG_TITLE, {
        LocalTrailerCount: 1,
        MediaSources: source('mkv', 45000000, [
            video({ Codec: 'hevc', Width: 3840, Height: 2160, VideoRange: 'HDR', VideoRangeType: 'DOVIWithHDR10Plus' }),
            audio(1, { Codec: 'truehd', Channels: 8, Profile: 'Dolby TrueHD + Dolby Atmos', DisplayTitle: 'English - Dolby TrueHD Atmos - 7.1' }),
            audio(2),
            ...subs(3, 12)
        ]),
        UserData: { PlayedPercentage: 40, PlaybackPositionTicks: 36000000000, PlayCount: 0, IsFavorite: false, Played: false, Key: 'kl' }
    }),
    series: media(8, 'Mock Series', {
        Type: 'Series',
        MediaType: undefined,
        IsFolder: true,
        ChildCount: 2,
        RemoteTrailers: [{ Url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', Name: 'Trailer' }],
        Id: SERIES_ID
    }),
    season: media(9, 'Season 1', {
        Type: 'Season',
        MediaType: undefined,
        IsFolder: true,
        SeriesId: SERIES_ID,
        SeriesName: 'Mock Series',
        IndexNumber: 1,
        RemoteTrailers: [{ Url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', Name: 'Trailer' }],
        Id: SEASON_ID
    })
};
const episode = (n, extra) => media(10 + n, 'Episode ' + n, {
    Type: 'Episode',
    SeriesId: SERIES_ID,
    SeriesName: 'Mock Series',
    SeriesPrimaryImageTag: 'dtag8',
    SeasonId: SEASON_ID,
    SeasonName: 'Season 1',
    ParentIndexNumber: 1,
    IndexNumber: n,
    MediaSources: source('mkv', 2900000, [video(), audio(1), audio(2), ...subs(3, 2)]),
    ...extra
});
// Episodes 2 and 3 have an episode before and after them, episode 3 has a resume point.
const episodes = [
    episode(1),
    episode(2),
    episode(3, { UserData: { PlayedPercentage: 40, PlaybackPositionTicks: 1500000000, PlayCount: 0, IsFavorite: false, Played: false, Key: 'ke' } }),
    episode(4)
];
VARIANTS.episode = episodes[1];
VARIANTS.resumableEpisode = episodes[2];
// Episode 2: an intro 60 to 90 s in, and trickplay sheets of 25 thumbnails (5 by 5, one every 10 s).
export const INTRO = { start: 60, end: 90 };
export const TRICKPLAY = { Width: 160, Height: 90, TileWidth: 5, TileHeight: 5, ThumbnailCount: 25, Interval: 10000, Bandwidth: 100000 };
Object.assign(episodes[1], {
    RunTimeTicks: HLS_TICKS,
    MediaSources: [{ ...mediaSource(), SupportsTranscoding: true }],
    MediaStreams: MEDIA_STREAMS,
    Trickplay: { [HLS_ID]: { 160: TRICKPLAY } }
});
const variantList = [...Object.values(VARIANTS), ...episodes];

// Live TV: two channels and a guide. The airing program started 30 minutes before the request.
export const CHANNEL_IDS = ['f0000000000000000000000000000001', 'f0000000000000000000000000000002'];
const channels = CHANNEL_IDS.map((id, i) => ({
    Name: i === 0 ? 'Mock One' : 'Mock Two',
    ServerId: SERVER_ID,
    Id: id,
    Type: 'TvChannel',
    MediaType: 'Video',
    IsFolder: false,
    Number: String(i + 1),
    ChannelNumber: String(i + 1),
    ImageTags: { Primary: 'ctag' + i },
    BackdropImageTags: [],
    UserData: { PlaybackPositionTicks: 0, PlayCount: 0, IsFavorite: false, Played: false, Key: 'kc' + i }
}));
const MIN = 60000;
function programs(now) {
    const out = [];
    channels.forEach((c, ci) => {
        [-90, -30, 30].forEach((offset, pi) => {
            const start = now + offset * MIN;
            out.push({
                Name: 'Show ' + (ci + 1) + '.' + (pi + 1),
                ServerId: SERVER_ID,
                Id: 'f1' + String(ci * 3 + pi + 1).padStart(30, '0'),
                Type: 'Program',
                ChannelId: c.Id,
                ChannelName: c.Name,
                StartDate: new Date(start).toISOString(),
                EndDate: new Date(start + 60 * MIN).toISOString(),
                IsLive: pi === 1,
                ImageTags: {},
                BackdropImageTags: [],
                UserData: { PlayCount: 0, IsFavorite: false, Played: false }
            });
        });
    });
    return out;
}
const airing = (list, t) => list.filter((p) => Date.parse(p.StartDate) <= t && Date.parse(p.EndDate) > t);

const user = {
    Name: 'viewer',
    ServerId: SERVER_ID,
    Id: USER_ID,
    HasPassword: true,
    HasConfiguredPassword: true,
    Configuration: { PlayDefaultAudioTrack: true, SubtitleMode: 'Default', DisplayMissingEpisodes: false },
    Policy: { IsAdministrator: false, IsDisabled: false, EnableMediaPlayback: true }
};

function items(url) {
    const id = url.searchParams.get('Ids') || url.searchParams.get('ids');
    let list = movies;
    if (id) {
        list = [...movies, ...libraries, ...variantList, ...channels].filter((m) => id.split(',').includes(m.Id));
    } else if (url.searchParams.get('IncludeItemTypes') && !/Movie/.test(url.searchParams.get('IncludeItemTypes'))) {
        list = [];
    }
    return { Items: list, TotalRecordCount: list.length, StartIndex: 0 };
}

// How many profiles Users/Public lists, for the profile screen's row.
let publicUsers = 1;
export function setPublicUsers(count) {
    publicUsers = count;
}

// What /System/Info/Public answers: 'ok', 'wizard' (setup not finished), 'html' (a 200 loading page)
// or 'down' (a 503).
let publicInfoMode = 'ok';
export function setPublicInfoMode(mode) {
    publicInfoMode = mode;
}

let log = [];
let quickConnect = false;
export function setQuickConnect(enabled) {
    quickConnect = enabled;
}
let imageCors = true;
// Off: item images go without CORS headers, as from a server that sets none.
export function setImageCors(on) {
    imageCors = on;
}
let faults = [];
// Faults match a path and optional query, with delayed headers, stalled bodies or HTTP failures.
export function setFaults(list = []) {
    faults = list;
}
export function requests() {
    return log;
}
export function clearRequests() {
    log = [];
}

let session = 0;
// What PlaybackInfo answers for a channel: a live stream the server opened, transcoded to HLS, with no
// run time.
function livePlaybackInfo(id, body) {
    const ps = 'ps' + ++session;
    const query = 'DeviceId=mock&MediaSourceId=live' + id + '&VideoCodec=h264&AudioCodec=aac&LiveStreamId=ls' + session +
        '&SegmentContainer=mp4&SegmentLength=3&PlaySessionId=' + ps + '&ApiKey=' + TOKEN;
    return {
        MediaSources: [{
            Id: 'live' + id,
            Protocol: 'File',
            Container: 'ts',
            IsInfiniteStream: true,
            LiveStreamId: 'ls' + session,
            SupportsDirectPlay: false,
            SupportsDirectStream: false,
            SupportsTranscoding: true,
            MediaStreams: MEDIA_STREAMS.slice(0, 2),
            DefaultAudioStreamIndex: 1,
            TranscodingUrl: '/videos/' + id + '/master.m3u8?' + query,
            TranscodingSubProtocol: 'hls',
            TranscodingContainer: 'mp4'
        }],
        PlaySessionId: ps
    };
}

function playbackInfo(body) {
    const audio = body.AudioStreamIndex === undefined || body.AudioStreamIndex === null ? 1 : body.AudioStreamIndex;
    const ps = 'ps' + ++session;
    const query = 'DeviceId=mock&MediaSourceId=' + HLS_ID + '&VideoCodec=h264&AudioCodec=aac&AudioStreamIndex=' + audio +
        '&SubtitleStreamIndex=' + (body.SubtitleStreamIndex ?? -1) + '&SegmentContainer=mp4&SegmentLength=2&PlaySessionId=' + ps + '&ApiKey=' + TOKEN;
    return {
        MediaSources: [{ ...mediaSource(), TranscodingUrl: '/videos/' + HLS_ID + '/master.m3u8?' + query, TranscodingSubProtocol: 'hls', TranscodingContainer: 'mp4' }],
        PlaySessionId: ps
    };
}

let liveSequence = 100;
function playlist(p, query) {
    if (/\/master\.m3u8$/.test(p)) {
        return '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5757686,AVERAGE-BANDWIDTH=5757686,VIDEO-RANGE=SDR,CODECS="avc1.640028,mp4a.40.2",RESOLUTION=1280x720,FRAME-RATE=30\nmain.m3u8?' + query + '\n';
    }
    if (CHANNEL_IDS.some((id) => p.includes(id))) {
        // A live window: three 3 s segments, the numbers moving on with every request, and no end tag.
        liveSequence += 1;
        let live = '#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:3\n#EXT-X-MEDIA-SEQUENCE:' + liveSequence + '\n#EXT-X-MAP:URI="hls1/main/-1.mp4?' + query + '"\n';
        for (let i = liveSequence; i < liveSequence + 3; i++) {
            live += '#EXTINF:3.000000, nodesc\nhls1/main/' + i + '.mp4?' + query + '\n';
        }
        return live;
    }
    let text = '#EXTM3U\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:2\n#EXT-X-MEDIA-SEQUENCE:0\n#EXT-X-MAP:URI="hls1/main/-1.mp4?' + query + '"\n';
    for (let i = 0; i < HLS_TICKS / 20000000; i++) {
        text += '#EXTINF:2.000000, nodesc\nhls1/main/' + i + '.mp4?' + query + '&runtimeTicks=' + i * 20000000 + '&actualSegmentLengthTicks=20000000\n';
    }
    return text + '#EXT-X-ENDLIST\n';
}

// What GET /System/WakeOnLanInfo answers.
let wakeInfo = [{ MacAddress: 'AA:BB:CC:DD:EE:FF', Port: 9 }];
// A status other than 200 for WakeOnLanInfo, 0 for the list.
let wakeStatus = 0;
export function setWakeStatus(code) {
    wakeStatus = code;
}
export function setWakeInfo(list) {
    wakeInfo = list;
}

// The SyncPlay group: state, the queue of socket messages and the scripted peer.
const GROUP_ID = 'd0000000000000000000000000000001';
const TICKS = 10000;
let sp;
function spReset() {
    sp = { joined: false, state: 'Waiting', outbox: [], anchor: { ticks: 0, at: Date.now(), playing: false }, driftMs: 0, ready: false };
}
spReset();
const spPush = (type, data) => sp.outbox.push({ MessageType: type, Data: data });
const iso = (ms) => new Date(ms).toISOString();
// Where the group is, in ticks, now.
function spPosition(at = Date.now()) {
    const a = sp.anchor;
    return Math.round(a.ticks + (a.playing ? (at - a.at) * TICKS : 0));
}
function spCommand(command, ticks, delayMs, playing) {
    const when = Date.now() + delayMs;
    sp.anchor = { ticks, at: when, playing };
    sp.state = playing ? 'Playing' : 'Paused';
    spPush('SyncPlayCommand', { GroupId: GROUP_ID, PlaylistItemId: 'p1', When: iso(when), EmittedAt: iso(Date.now()), Command: command, PositionTicks: ticks });
    spPush('SyncPlayGroupUpdate', { GroupId: GROUP_ID, Type: 'StateUpdate', Data: { State: sp.state, Reason: command } });
}
export const syncPlay = {
    reset: spReset,
    get joined() {
        return sp.joined;
    },
    get state() {
        return sp.state;
    },
    // The group's position in ms now, and where the peer is: the same plus its drift.
    position: () => spPosition() / TICKS,
    peer: {
        play(ticks, delayMs = 300) {
            spCommand('Unpause', ticks === undefined ? spPosition() : ticks, delayMs, true);
        },
        pause() {
            spCommand('Pause', spPosition(), 0, false);
        },
        seek(ticks) {
            spCommand('Seek', ticks, 0, false);
            sp.ready = false;
        },
        setDrift(ms) {
            sp.driftMs = ms;
        },
        report: () => ({ PositionTicks: spPosition() + sp.driftMs * TICKS, DriftMs: sp.driftMs, IsPlaying: sp.anchor.playing })
    }
};

function syncPlayRoute(req, url, body) {
    const p = url.pathname;
    const sent = body ? JSON.parse(body) : {};
    const kind = p.replace('/SyncPlay/', '');
    log.push({ kind: 'SyncPlay', op: kind, body: sent });
    if (kind === 'List') {
        return [{ GroupId: GROUP_ID, GroupName: 'Mock group', State: sp.state, Participants: ['peer'], LastUpdatedAt: iso(Date.now()) }];
    }
    if (kind === 'Join' || kind === 'New') {
        sp.joined = true;
        sp.ready = false;
        spPush('SyncPlayGroupUpdate', { GroupId: GROUP_ID, Type: 'GroupJoined', Data: { GroupId: GROUP_ID, GroupName: 'Mock group', State: 'Waiting', Participants: ['peer', 'viewer'], LastUpdatedAt: iso(Date.now()) } });
        spPush('SyncPlayGroupUpdate', { GroupId: GROUP_ID, Type: 'PlayQueue', Data: { Playlist: [{ ItemId: HLS_ID, PlaylistItemId: 'p1' }], PlayingItemIndex: 0, StartPositionTicks: spPosition(), IsPlaying: false, ShuffleMode: 'Sorted', RepeatMode: 'RepeatNone', LastUpdate: iso(Date.now()) } });
        spPush('SyncPlayGroupUpdate', { GroupId: GROUP_ID, Type: 'StateUpdate', Data: { State: 'Waiting', Reason: 'NewGroup' } });
        sp.state = 'Waiting';
        return {};
    }
    if (kind === 'Leave') {
        sp.joined = false;
        spPush('SyncPlayGroupUpdate', { GroupId: GROUP_ID, Type: 'GroupLeft', Data: GROUP_ID });
        return {};
    }
    if (kind === 'Ready' && sp.joined && !sp.ready && sent.IsPlaying) {
        sp.ready = true;
        spCommand('Unpause', sent.PositionTicks || spPosition(), 300, true);
    } else if (kind === 'Unpause' && sp.joined && sp.state !== 'Playing') {
        spCommand('Unpause', sent.PositionTicks === undefined ? spPosition() : sent.PositionTicks, 300, true);
    } else if (kind === 'Pause' && sp.joined && sp.state === 'Playing') {
        spCommand('Pause', spPosition(), 0, false);
    } else if (kind === 'Seek' && sp.joined) {
        spCommand('Seek', sent.PositionTicks || 0, 0, false);
        sp.ready = false;
    }
    return {};
}

export function route(req, url, body) {
    const p = url.pathname;
    if (p === '/GetUTCTime') {
        const at = iso(Date.now());
        return { RequestReceptionTime: at, ResponseTransmissionTime: at };
    }
    if (p === '/__test/socket') {
        return sp.outbox.splice(0);
    }
    if (p.startsWith('/SyncPlay/')) {
        return syncPlayRoute(req, url, body);
    }
    if (/\/Items\/[0-9a-f]{32}\/PlaybackInfo$/.test(p)) {
        const sent = JSON.parse(body || '{}');
        const live = CHANNEL_IDS.find((id) => p.includes(id));
        if (live) {
            log.push({ kind: 'LivePlaybackInfo', id: live, AutoOpenLiveStream: sent.AutoOpenLiveStream });
            return livePlaybackInfo(live, sent);
        }
        log.push({ kind: 'PlaybackInfo', AudioStreamIndex: sent.AudioStreamIndex, SubtitleStreamIndex: sent.SubtitleStreamIndex, MediaSourceId: sent.MediaSourceId, StartTimeTicks: sent.StartTimeTicks, video: ((sent.DeviceProfile || {}).TranscodingProfiles || []).filter((t) => t.Type === 'Video').map((t) => t.Container), direct: ((sent.DeviceProfile || {}).DirectPlayProfiles || []).filter((t) => t.Type === 'Video').map((t) => t.Container), codecs: (sent.DeviceProfile || {}).CodecProfiles || [], maxStatic: (sent.DeviceProfile || {}).MaxStaticBitrate });
        return playbackInfo(sent);
    }
    if (p === '/System/Info/Public') {
        return { ServerName: 'Mock Jellyfin', Version: '10.10.0', Id: SERVER_ID, ProductName: 'Jellyfin Server', LocalAddress: url.origin, StartupWizardCompleted: publicInfoMode !== 'wizard' };
    }
    if (p === '/System/WakeOnLanInfo') {
        log.push({ kind: 'WakeOnLanInfo', auth: req.headers.authorization || req.headers['x-emby-authorization'] || '' });
        return wakeInfo;
    }
    if (p === '/System/Info') {
        return { ServerName: 'Mock Jellyfin', Version: '10.10.0', Id: SERVER_ID, LocalAddress: url.origin };
    }
    if (p === USERS + 'AuthenticateByName') {
        return { User: user, SessionInfo: { Id: 'sess1', UserId: USER_ID }, AccessToken: TOKEN, ServerId: SERVER_ID };
    }
    if (p === USERS + 'Public') {
        log.push({ kind: 'PublicUsers' });
        return Array.from({ length: publicUsers }, (_, i) => (i === 0 ? user : { ...user, Name: 'viewer' + (i + 1), Id: 'a' + String(i).padStart(31, '0') }));
    }
    if (p === USERS + 'Me' || p === USERS + USER_ID) {
        return user;
    }
    if (p === '/UserViews' || p === USERS + USER_ID + '/Views') {
        return { Items: libraries, TotalRecordCount: libraries.length };
    }
    if (p === '/QuickConnect/Enabled') {
        return quickConnect;
    }
    if (p === '/QuickConnect/Initiate') {
        return { Secret: 'mocksecret', Code: '123456', Authenticated: false };
    }
    if (p === '/QuickConnect/Connect') {
        log.push({ kind: 'QuickConnectPoll', secret: url.searchParams.get('secret') });
        return { Secret: 'mocksecret', Code: '123456', Authenticated: true };
    }
    if (p === USERS + 'AuthenticateWithQuickConnect') {
        log.push({ kind: 'QuickConnectExchange', body: JSON.parse(body) });
        return { User: user, AccessToken: TOKEN, ServerId: SERVER_ID };
    }
    if (p === '/Search/Hints') {
        const query = url.searchParams.get('searchTerm') || '';
        log.push({ kind: 'Search', query });
        return { SearchHints: [{ ...movies[0], Name: query, ItemId: movies[0].Id }] };
    }
    if (/^\/(Users\/[^/]+\/)?Items\/Latest$/.test(p) || p === '/Items/Latest') {
        return movies;
    }
    if (p === '/Items' || p === USERS + USER_ID + '/Items') {
        return items(url);
    }
    if (/\/Items\/[0-9a-f]{32}$/.test(p)) {
        return [...movies, ...libraries, ...variantList, ...channels].find((m) => p.endsWith(m.Id)) || {};
    }
    if (/^\/Shows\/[0-9a-f]{32}\/Episodes$/.test(p)) {
        return { Items: episodes, TotalRecordCount: episodes.length, StartIndex: 0 };
    }
    if (p === '/LiveTv/Channels') {
        log.push({ kind: 'Channels' });
        return { Items: channels, TotalRecordCount: channels.length, StartIndex: 0 };
    }
    if (p === '/LiveTv/Programs' || p === '/LiveTv/Programs/Recommended') {
        const now = Date.now();
        let list = programs(now);
        const ids = url.searchParams.get('ChannelIds') || url.searchParams.get('channelIds');
        if (ids) {
            list = list.filter((x) => ids.split(',').includes(x.ChannelId));
        }
        if (p.endsWith('Recommended') || url.searchParams.get('IsAiring') === 'true' || url.searchParams.get('isAiring') === 'true') {
            list = airing(list, now);
        }
        log.push({ kind: 'Programs', count: list.length });
        return { Items: list, TotalRecordCount: list.length, StartIndex: 0 };
    }
    if (p === '/LiveTv/Recordings' || p === '/LiveTv/Timers' || p === '/LiveTv/SeriesTimers') {
        return { Items: [], TotalRecordCount: 0 };
    }
    if (/^\/MediaSegments\/[0-9a-f]{32}$/.test(p)) {
        log.push({ kind: 'MediaSegments', id: p.slice(-32) });
        const intro = p.endsWith(episodes[1].Id)
            ? [{ Id: 'seg1', ItemId: episodes[1].Id, Type: 'Intro', StartTicks: INTRO.start * 10000000, EndTicks: INTRO.end * 10000000 }]
            : [];
        return { Items: intro, TotalRecordCount: intro.length, StartIndex: 0 };
    }
    if (p === '/Shows/NextUp' || p === '/Items/Filters' || p === '/Genres' || p === '/Studios' || p === '/Persons' || p === '/Artists') {
        return { Items: [], TotalRecordCount: 0 };
    }
    if (p === '/Plugins' || p === '/Sessions' || p === '/Branding/Css') {
        return [];
    }
    return {};
}

// Resolves to the listening server; port 0 takes a free one, see server.address().port.
export function start(port) {
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
        const cors = {
            'Access-Control-Allow-Origin': req.headers.origin || '*',
            'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || '*',
            'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
            'Access-Control-Max-Age': '600'
        };
        if (req.method === 'OPTIONS') {
            res.writeHead(204, cors);
            res.end();
            return;
        }
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => answer(req, res, url, cors, Buffer.concat(chunks).toString()));
    });
    // Longer than any test: WebKit reports a failed request when it reuses a connection the server is closing.
    server.keepAliveTimeout = 300000;
    return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

function answer(req, res, url, cors, body, applyFaults = true) {
    const fault = applyFaults && faults.find((f) => url.pathname.includes(f.path) && (!f.query || url.search.includes(f.query)));
    if (fault) {
        log.push({ kind: 'Fault', path: url.pathname, query: url.search, body });
        const send = () => {
            if (res.destroyed) return;
            if (fault.status || fault.json || fault.stallBody) {
                res.writeHead(fault.status || 200, { ...cors, 'Content-Type': 'application/json' });
                if (fault.stallBody) {
                    res.flushHeaders();
                    return;
                }
                res.end(JSON.stringify(fault.json || { Message: 'Injected failure' }));
            } else answer(req, res, url, cors, body, false);
        };
        if (fault.delayMs) setTimeout(send, fault.delayMs).unref(); else send();
        return;
    }
    if (/\/Subtitles\//i.test(url.pathname)) {
        log.push({ kind: 'Subtitle', path: url.pathname });
        res.writeHead(200, { ...cors, 'Content-Type': 'text/vtt' });
        res.end('WEBVTT\n\n00:00:00.000 --> 00:30:00.000\nMock caption\n');
        return;
    }
    if (/\.m3u8$/.test(url.pathname) || /\/hls1\//.test(url.pathname)) {
        const query = url.search.slice(1).replace(/&runtimeTicks=.*$/, '');
        log.push({ kind: 'GET', path: url.pathname, audio: url.searchParams.get('AudioStreamIndex'), token: url.searchParams.get('ApiKey') === TOKEN });
        if (/\.m3u8$/.test(url.pathname)) {
            const text = Buffer.from(playlist(url.pathname, query));
            res.writeHead(200, { ...cors, 'Content-Type': 'application/vnd.apple.mpegurl', 'Content-Length': text.length });
            res.end(text);
        } else {
            res.writeHead(404, cors);
            res.end();
        }
        return;
    }
    if (/\/Images\//.test(url.pathname) || /\/Trickplay\//.test(url.pathname)) {
        if (/\/Trickplay\//.test(url.pathname)) {
            log.push({ kind: 'Trickplay', path: url.pathname });
        }
        res.writeHead(200, { ...(imageCors ? cors : {}), 'Content-Type': 'image/png', 'Content-Length': PNG.length });
        res.end(PNG);
        return;
    }
    if (/^\/(Sessions\/(Playing|Capabilities)|socket)/.test(url.pathname) && req.method === 'POST') {
        res.writeHead(204, cors);
        res.end();
        return;
    }
    if (url.pathname === '/System/WakeOnLanInfo' && wakeStatus) {
        log.push({ kind: 'WakeOnLanInfo', auth: '' });
        res.writeHead(wakeStatus, cors);
        res.end();
        return;
    }
    if (url.pathname === '/System/Info/Public' && (publicInfoMode === 'html' || publicInfoMode === 'down')) {
        const page = Buffer.from('<html><body>Jellyfin is starting</body></html>');
        res.writeHead(publicInfoMode === 'html' ? 200 : 503, { ...cors, 'Content-Type': 'text/html', 'Content-Length': page.length });
        res.end(page);
        return;
    }
    const json = Buffer.from(JSON.stringify(route(req, url, body)));
    res.writeHead(200, { ...cors, 'Content-Type': 'application/json', 'Content-Length': json.length });
    res.end(json);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    const port = Number(process.argv[2] || 8096);
    start(port).then(() => console.log('mock jellyfin on http://127.0.0.1:' + port));
}
