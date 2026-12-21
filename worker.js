
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization"
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "Content-Type": "application/json" }
  });

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS")
      return new Response(null, { headers: cors });

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === "/") {
        return json({
          app: "INSTANT TIME",
          slogan: "THE WORLD IN REAL TIME",
          status: "online"
        });
      }

      // CHANNEL DIRECTORY
      if (path === "/api/channels" && request.method === "GET") {
        const country = url.searchParams.get("country");
        const category = url.searchParams.get("category");

        let sql = `SELECT id, channel_name, youtube_channel_id,
          country, language, category
          FROM channels WHERE 1=1`;
        const params = [];

        if (country) {
          sql += " AND country = ?";
          params.push(country);
        }

        if (category) {
          sql += " AND category = ?";
          params.push(category);
        }

        sql += " ORDER BY country, channel_name LIMIT 300";

        const result = await env.DB.prepare(sql)
          .bind(...params).all();

        return json({
          total: result.results.length,
          channels: result.results
        });
      }

      // YOUTUBE VIDEO AND LIVE SEARCH
      if (path === "/api/youtube" && request.method === "GET") {
        if (!env.YOUTUBE_API_KEY)
          return json({ error: "YouTube API key not configured." }, 503);

        const q = url.searchParams.get("q") || "world news";
        const live = url.searchParams.get("live") === "true";

        const api = new URL(
          "https://www.googleapis.com/youtube/v3/search"
        );

        api.searchParams.set("part", "snippet");
        api.searchParams.set("type", "video");
        api.searchParams.set("maxResults", "25");
        api.searchParams.set("q", q);
        api.searchParams.set("key", env.YOUTUBE_API_KEY);

        if (live) api.searchParams.set("eventType", "live");

        const result = await fetch(api);
        const data = await result.json();

        if (!result.ok) return json({ error: "YouTube API error", details: data.error }, 502);

        return json({
          videos: data.items.map(item => ({
            videoId: item.id.videoId,
            title: item.snippet.title,
            channel: item.snippet.channelTitle,
            channelId: item.snippet.channelId,
            thumbnail: item.snippet.thumbnails.high?.url,
            publishedAt: item.snippet.publishedAt,
            live: live
          }))
        });
      }

      // FOOTBALL FIXTURES AND LIVE SCORES
      if (path === "/api/football" && request.method === "GET") {
        if (!env.FOOTBALL_API_KEY)
          return json({ error: "Football API key not configured." }, 503);

        const live = url.searchParams.get("live") === "true";
        const endpoint = live
          ? "https://v3.football.api-sports.io/fixtures?live=all"
          : "https://v3.football.api-sports.io/fixtures?next=20";

        const result = await fetch(endpoint, {
          headers: { "x-apisports-key": env.FOOTBALL_API_KEY }
        });

        return json(await result.json());
      }

      // COMMUNITY POSTS
      if (path === "/api/posts" && request.method === "GET") {
        const result = await env.DB.prepare(`
          SELECT p.id, p.content, p.created_at, u.full_name
          FROM posts p JOIN users u ON u.id = p.user_id
          ORDER BY p.id DESC LIMIT 50
        `).all();

        return json({ posts: result.results });
      }

      return json({ error: "Route not found." }, 404);

    } catch (error) {
      console.error(error);
      return json({ error: "Server error." }, 500);
    }
  }
};
