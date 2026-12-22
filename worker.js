export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    if (!env.DB) {
      return jsonResponse({ error: "Missing D1 binding DB" }, 500);
    }

    // 1) Sync & verify 300 channels into D1
    if (url.pathname === "/api/sync-channels") {
      if (!env.YOUTUBE_API_KEY) {
        return jsonResponse({ error: "Missing YOUTUBE_API_KEY secret" }, 500);
      }
      const result = await syncChannelsToD1(env);
      return jsonResponse(result);
    }

    // 2) List verified channels & failed seeds from D1
    if (url.pathname === "/api/channels") {
      const region = (url.searchParams.get("region") || "all").toLowerCase();
      const category = (url.searchParams.get("category") || "all").toLowerCase();

      const where = [];
      const binds = [];
      if (region !== "all") {
        where.push("region = ?");
        binds.push(region);
      }
      if (category !== "all") {
        where.push("category = ?");
        binds.push(category);
      }

      const sql = `SELECT * FROM channels ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY region, name`;
      const rows = await env.DB.prepare(sql).bind(...binds).all();
      const failed = await env.DB.prepare("SELECT * FROM failed_channels ORDER BY updated_at DESC").all();

      return jsonResponse({
        total: rows.results.length,
        ethiopia: rows.results.filter((c) => c.region === "et").length,
        world: rows.results.filter((c) => c.region === "world").length,
        failedCount: failed.results.length,
        channels: rows.results,
        failed: failed.results,
      });
    }

    // 3) Refresh videos + live status into D1 (optional manual trigger)
    if (url.pathname === "/api/refresh") {
      if (!env.YOUTUBE_API_KEY) {
        return jsonResponse({ error: "Missing YOUTUBE_API_KEY secret" }, 500);
      }
      const summary = await refreshFeedToD1(env);
      return jsonResponse(summary);
    }

    // 4) Query feed from D1
    if (url.pathname === "/api/feed") {
      const region = (url.searchParams.get("region") || "all").toLowerCase();
      const category = (url.searchParams.get("category") || "all").toLowerCase();
      const liveOnly = url.searchParams.get("liveOnly") === "1";
      const limit = Math.min(Number(url.searchParams.get("limit") || 100), 300);

      if (url.searchParams.get("refresh") === "1" && env.YOUTUBE_API_KEY) {
        ctx.waitUntil(refreshFeedToD1(env));
      }

      const where = [];
      const binds = [];
      if (region !== "all") {
        where.push("region = ?");
        binds.push(region);
      }
      if (category !== "all") {
        where.push("category = ?");
        binds.push(category);
      }
      if (liveOnly) {
        where.push("is_live = 1");
      }

      const sql = `
        SELECT * FROM videos
        ${where.length ? "WHERE " + where.join(" AND ") : ""}
        ORDER BY is_live DESC, concurrent_viewers DESC, published_at DESC
        LIMIT ?
      `;
      binds.push(limit);

      const res = await env.DB.prepare(sql).bind(...binds).all();
      const items = res.results.map((r) => ({
        videoId: r.video_id,
        title: r.title,
        channelId: r.channel_id,
        channelName: r.channel_name,
        region: r.region,
        category: r.category,
        isLive: Boolean(r.is_live),
        liveStatus: r.live_status,
        concurrentViewers: r.concurrent_viewers,
        viewCount: r.view_count,
        publishedAt: r.published_at,
        thumbnail: r.thumbnail,
        watchUrl: r.watch_url,
        embedUrl: r.embed_url,
        updatedAt: r.updated_at,
      }));

      return jsonResponse({
        storage: "d1",
        filters: { region, category, liveOnly, limit },
        count: items.length,
        liveCount: items.filter((i) => i.isLive).length,
        items,
      });
    }

    return jsonResponse({
      endpoints: [
        "GET /api/sync-channels",
        "GET /api/channels?region=all|et|world&category=all|sport|news",
        "GET /api/refresh",
        "GET /api/feed?region=all|et|world&category=all|sport|news&liveOnly=0|1&limit=100",
      ],
    }, 404);
  },

  async scheduled(event, env, ctx) {
    if (!env.DB || !env.YOUTUBE_API_KEY) return;
    const countRow = await env.DB.prepare("SELECT COUNT(*) AS cnt FROM channels").first();
    if (!countRow || Number(countRow.cnt) === 0) {
      await syncChannelsToD1(env);
    }
    await refreshFeedToD1(env);
  },
};

// ============================================================================
// SEED LISTS: 30 ETHIOPIA + 270 WORLD (Sport & News)
// ============================================================================
const ETHIOPIA_CHANNELS = [
  { id: "UCe5GampFguJQcPv2i25Awgw", handle: "@addissport", region: "et", category: "sport" },
  { handle: "@fanamediacorporation", region: "et", category: "news" },
  { handle: "@ebcethiopia", region: "et", category: "news" },
  { handle: "@WaltaTV", region: "et", category: "news" },
  { handle: "@ArtsTvWorld", region: "et", category: "news" },
  { handle: "@EBS_TV", region: "et", category: "news" },
  { handle: "@KanaTelevision", region: "et", category: "news" },
  { handle: "@NahooTV", region: "et", category: "news" },
  { handle: "@AhaduTV", region: "et", category: "news" },
  { handle: "@AshamTV", region: "et", category: "news" },
  { handle: "@BalageruTV", region: "et", category: "news" },
  { handle: "@OBN_Oromia", region: "et", category: "news" },
  { handle: "@AmharaMediaCorporation", region: "et", category: "news" },
  { handle: "@TigraiTV", region: "et", category: "news" },
  { handle: "@AddisMediaNetwork", region: "et", category: "news" },
  { handle: "@BBCNewsAmharic", region: "et", category: "news" },
  { handle: "@VOAAmharic", region: "et", category: "news" },
  { handle: "@DWAmharic", region: "et", category: "news" },
  { handle: "@VOAAfaanOromoo", region: "et", category: "news" },
  { handle: "@BBCNewsAfaanOromoo", region: "et", category: "news" },
  { handle: "@EthiopiaPremierLeague", region: "et", category: "sport" },
  { handle: "@SuperSportEthiopia", region: "et", category: "sport" },
  { handle: "@BisratFM", region: "et", category: "sport" },
  { handle: "@ShegerFM1021", region: "et", category: "news" },
  { handle: "@EthioFM1078", region: "et", category: "news" },
  { handle: "@Zehabesha", region: "et", category: "news" },
  { handle: "@MerejaTV", region: "et", category: "news" },
  { handle: "@ESATtvEthiopia", region: "et", category: "news" },
  { handle: "@PrimeMediaEthiopia", region: "et", category: "news" },
  { handle: "@AbayMedia", region: "et", category: "news" },
];

const WORLD_HANDLES_SPORT = [
  "@FIFA", "@UEFA", "@PremierLeague", "@LaLiga", "@SerieA", "@Bundesliga", "@Ligue1",
  "@ESPN", "@ESPNFC", "@SkySports", "@SkySportsFootball", "@SkySportsNews", "@BTSport",
  "@TNTSports", "@CBSSports", "@CBSSportsGolazo", "@NBCSports", "@FOXSports", "@FOXSoccer",
  "@beINSPORTS", "@DAZN", "@DAZNFootball", "@Eurosport", "@Olympic", "@Olympics",
  "@NBA", "@NFL", "@MLB", "@NHL", "@UFC", "@WWE", "@Formula1", "@MotoGP",
  "@ATP", "@WTA", "@Wimbledon", "@USOpen", "@RolandGarros", "@AustralianOpen",
  "@ICC", "@EnglandCricket", "@CricketAustralia", "@BCCI", "@WorldAthletics",
  "@FIBA", "@FIVBVolleyball", "@BWF", "@PGA", "@PGATOUR", "@DPWorldTour",
  "@RedBull", "@BleacherReport", "@BRFootball", "@GOAL", "@433", "@OneFootball",
  "@Transfermarkt", "@FabrizioRomano", "@TheAthleticFC", "@TifoFootball",
  "@Arsenal", "@ChelseaFC", "@LiverpoolFC", "@ManUtd", "@ManCity", "@TottenhamHotspur",
  "@RealMadrid", "@FCBarcelona", "@AtleticoMadrid", "@Juventus", "@ACMilan", "@Inter",
  "@BayernMunich", "@BVB", "@PSG", "@Ajax", "@Benfica", "@FCPorto",
  "@AlHilal", "@AlNassr", "@InterMiamiCF", "@LAGalaxy", "@MLS", "@CONMEBOL",
  "@CopaAmerica", "@AFCON", "@CAF_Online", "@AFC", "@CONCACAF",
  "@SportingNews", "@YahooSports", "@talkSPORT", "@OptusSport", "@SuperSport",
  "@StarSports", "@SonySportsNetwork", "@JioCinemaSports", "@TSN", "@Sportsnet",
  "@Marca", "@AS", "@MundoDeportivo", "@LEquipe", "@GazzettaDelloSport",
  "@Kicker", "@BildSport", "@RecordPortugal", "@ABola", "@Ole",
  "@TyCSports", "@ESPNDeportes", "@FOXDeportes", "@TUDN", "@ClaroSports",
  "@CanalPlusSport", "@RMCSport", "@Sport1", "@ZDFsport", "@ARDsportschau",
  "@BBCSport", "@ITVSport", "@Channel4Sport", "@ViaplaySport", "@ZiggoSport",
  "@ElevenSports", "@PolsatSport", "@ArenaSport", "@NovaSports", "@CosmoteSport",
  "@MatchTV", "@SetantaSports", "@beINSPORTSFrance", "@beINSPORTSMENA", "@ADSportsTV",
  "@DubaiSports", "@KSA_Sports", "@AlkassSports", "@OnTimeSports", "@SSC_Sports",
];

const WORLD_HANDLES_NEWS = [
  "@BBCNews", "@BBCWorld", "@CNN", "@CNNInternational", "@AlJazeeraEnglish", "@AlJazeera",
  "@Reuters", "@AssociatedPress", "@AFP", "@DWNews", "@FRANCE24English", "@FRANCE24",
  "@SkyNews", "@SkyNewsAustralia", "@NBCNews", "@CBSNews", "@ABCNews", "@PBSNewsHour",
  "@FoxNews", "@MSNBC", "@CNBC", "@Bloomberg", "@BloombergTelevision", "@FinancialTimes",
  "@TheEconomist", "@WallStreetJournal", "@nytimes", "@WashingtonPost", "@TheGuardian",
  "@Independent", "@Telegraph", "@Channel4News", "@ITVNews", "@Euronews",
  "@TRTWorld", "@CGTN", "@NHKWorld", "@ArirangNews", "@KBSWorldNews", "@WION",
  "@NDTV", "@IndiaToday", "@TimesNow", "@RepublicWorld", "@Firstpost", "@DDIndia",
  "@CNA", "@ABCNewsAustralia", "@9NewsAustralia", "@7NEWS", "@SBSNews",
  "@CBCNews", "@CTVNews", "@GlobalNews", "@CP24", "@News18",
  "@SABCNews", "@eNCA", "@ChannelsTelevision", "@AriseNews", "@TVCNewsNigeria",
  "@KTNNewsKenya", "@CitizenTVKenya", "@NTVKenya", "@NTVUganda", "@UBCTVUganda",
  "@RwandaTV", "@TBC1Tanzania", "@AzamTV", "@AfricaNews", "@VOANews",
  "@RFERL", "@RadioFreeAsia", "@UN", "@WHO", "@WorldBank",
  "@IMF", "@WEF", "@NASA", "@ESA", "@NatGeo",
  "@Discovery", "@VICE", "@VICENews", "@Vox", "@NowThisNews",
  "@DemocracyNow", "@TheYoungTurks", "@BreakingPoints", "@DailyWire", "@TheHill",
  "@Politico", "@Axios", "@BusinessInsider", "@Forbes", "@FortuneMagazine",
  "@YahooFinance", "@MarketWatch", "@Investingcom", "@CoinDesk", "@TechCrunch",
  "@TheVerge", "@WIRED", "@MITTechnologyReview", "@CNET", "@Engadget",
  "@ElPais", "@ElMundo", "@RTVE", "@LeMonde", "@LeFigaro",
  "@BFMTV", "@CNEWS", "@ARDTagesschau", "@ZDFheute", "@Welt",
  "@DerSpiegel", "@RAI", "@TGcom24", "@ANSA", "@NOS",
  "@RTLNieuws", "@SVTNyheter", "@NRK", "@DRNyheder", "@YLEUutiset",
  "@RTENews", "@Swissinfo", "@ORF", "@TVPWorld", "@Digi24HD",
  "@KyivIndependent", "@Ukrinform", "@Meduza", "@CurrentTimeTV", "@i24NEWS",
  "@TimesOfIsrael", "@Haaretz", "@MiddleEastEye", "@ArabNews", "@AlArabiyaEnglish",
  "@AsharqNews", "@SkyNewsArabia", "@TRTArabi", "@DWArabic", "@BBCArabic",
];

function getSeedChannels300() {
  const worldSport = WORLD_HANDLES_SPORT.slice(0, 135).map((handle) => ({ handle, region: "world", category: "sport" }));
  const worldNews = WORLD_HANDLES_NEWS.slice(0, 135).map((handle) => ({ handle, region: "world", category: "news" }));
  return [...ETHIOPIA_CHANNELS.slice(0, 30), ...worldSport, ...worldNews].slice(0, 300);
}

// ============================================================================
// SYNC VERIFIED CHANNELS -> D1
// ============================================================================
async function syncChannelsToD1(env) {
  const seeds = getSeedChannels300();
  const now = new Date().toISOString();
  let verified = 0;
  let failed = 0;

  for (const batch of chunk(seeds, 20)) {
    await Promise.all(
      batch.map(async (item) => {
        const seedKey = item.id || item.handle;
        try {
          const params = item.id?.startsWith("UC")
            ? { part: "id,snippet,contentDetails", id: item.id, key: env.YOUTUBE_API_KEY }
            : { part: "id,snippet,contentDetails", forHandle: item.handle.replace(/^@/, ""), key: env.YOUTUBE_API_KEY };

          const data = await ytGet("channels", params);
          const ch = data.items?.[0];
          if (!ch?.id) {
            failed++;
            await env.DB.prepare(
              `INSERT OR REPLACE INTO failed_channels (seed_key, handle, region, category, reason, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)`
            ).bind(seedKey, item.handle || "", item.region, item.category, "Not found", now).run();
            return;
          }

          await env.DB.prepare(
            `INSERT OR REPLACE INTO channels (id, handle, name, uploads_id, region, category, verified_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).bind(
            ch.id,
            item.handle || ch.snippet?.customUrl || "",
            ch.snippet?.title || item.handle || ch.id,
            ch.contentDetails?.relatedPlaylists?.uploads || "",
            item.region,
            item.category,
            now
          ).run();

          await env.DB.prepare("DELETE FROM failed_channels WHERE seed_key = ?").bind(seedKey).run();
          verified++;
        } catch (err) {
          failed++;
          await env.DB.prepare(
            `INSERT OR REPLACE INTO failed_channels (seed_key, handle, region, category, reason, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          ).bind(seedKey, item.handle || "", item.region, item.category, String(err.message || err).slice(0, 200), now).run();
        }
      })
    );
  }

  return { requested: seeds.length, verified, failed, syncedAt: now };
}

// ============================================================================
// REFRESH FEED (ATOM RSS + BATCH 50 videos.list) -> D1
// ============================================================================
async function refreshFeedToD1(env) {
  const chRes = await env.DB.prepare("SELECT * FROM channels").all();
  const channels = chRes.results || [];
  if (channels.length === 0) {
    return { updated: 0, message: "No channels in D1. Call /api/sync-channels first." };
  }

  const channelMap = new Map(channels.map((c) => [c.id, c]));
  const rawVideos = [];

  for (const batch of chunk(channels, 30)) {
    const resList = await Promise.all(
      batch.map(async (ch) => {
        try {
          const resp = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${ch.id}`);
          if (!resp.ok) return [];
          const xml = await resp.text();
          return parseAtomEntries(xml, ch.id).slice(0, 2);
        } catch {
          return [];
        }
      })
    );
    rawVideos.push(...resList.flat());
  }

  const uniqueVideoIds = [...new Set(rawVideos.map((v) => v.videoId).filter(Boolean))];
  const liveMeta = new Map();

  for (const batch of chunk(uniqueVideoIds, 50)) {
    try {
      const data = await ytGet("videos", {
        part: "snippet,liveStreamingDetails,statistics",
        id: batch.join(","),
        maxResults: 50,
        key: env.YOUTUBE_API_KEY,
      });
      for (const v of data.items || []) {
        const status = v.snippet?.liveBroadcastContent || "none";
        liveMeta.set(v.id, {
          isLive: status === "live" ? 1 : 0,
          liveStatus: status,
          concurrentViewers: Number(v.liveStreamingDetails?.concurrentViewers || 0),
          viewCount: Number(v.statistics?.viewCount || 0),
          thumbnail: v.snippet?.thumbnails?.medium?.url || v.snippet?.thumbnails?.default?.url || "",
        });
      }
    } catch {
      // Skip failing batch
    }
  }

  const now = new Date().toISOString();
  const statements = [];

  for (const v of rawVideos) {
    const ch = channelMap.get(v.channelId);
    if (!ch) continue;
    const meta = liveMeta.get(v.videoId) || {
      isLive: 0,
      liveStatus: "none",
      concurrentViewers: 0,
      viewCount: 0,
      thumbnail: `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`,
    };
    const category = classifyCategory(v.title, ch.category);
    const thumb = meta.thumbnail || `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg`;

    statements.push(
      env.DB.prepare(
        `INSERT OR REPLACE INTO videos (
          video_id, channel_id, channel_name, region, category, title,
          published_at, thumbnail, watch_url, embed_url, is_live, live_status,
          concurrent_viewers, view_count, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        v.videoId,
        ch.id,
        ch.name,
        ch.region,
        category,
        v.title,
        v.publishedAt,
        thumb,
        `https://youtu.be/${v.videoId}`,
        `https://www.youtube.com/embed/${v.videoId}`,
        meta.isLive,
        meta.liveStatus,
        meta.concurrentViewers,
        meta.viewCount,
        now
      )
    );
  }

  for (const batch of chunk(statements, 100)) {
    await env.DB.batch(batch);
  }

  return {
    channelsCount: channels.length,
    videosUpserted: statements.length,
    liveCount: [...liveMeta.values()].filter((m) => m.isLive === 1).length,
    updatedAt: now,
  };
}

function parseAtomEntries(xml, channelId) {
  const entries = [];
  const regex = /<entry>([\s\S]*?)<\/entry>/g;
  let match;
  while ((match = regex.exec(xml)) !== null) {
    const block = match[1];
    const videoId = (block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1] || "";
    const title = decodeXml((block.match(/<title>([^<]+)<\/title>/) || [])[1] || "");
    const publishedAt = (block.match(/<published>([^<]+)<\/published>/) || [])[1] || "";
    if (videoId) entries.push({ videoId, channelId, title, publishedAt });
  }
  return entries;
}

function decodeXml(str) {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function classifyCategory(title, fallback) {
  const t = title.toLowerCase();
  const sportWords = ["sport", "football", "soccer", "premier league", "champions league", "nba", "ufc", "f1", "goal", "match", "kubbaa", "ispoortii"];
  const newsWords = ["news", "breaking", "live news", "odu", "oduulee", "report", "world news"];
  if (sportWords.some((w) => t.includes(w))) return "sport";
  if (newsWords.some((w) => t.includes(w))) return "news";
  return fallback;
}

async function ytGet(endpoint, params) {
  const qs = new URLSearchParams(params);
  const res = await fetch(`https://www.googleapis.com/youtube/v3/${endpoint}?${qs}`);
  if (!res.ok) throw new Error(`YouTube ${endpoint} (${res.status})`);
  return res.json();
}

function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders() },
  });
}
