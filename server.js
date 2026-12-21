
const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const { Pool } = require("pg");
require("dotenv").config();

const app = express();

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(express.static("public"));

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes("render.com")
    ? { rejectUnauthorized: false }
    : false
});

if (!JWT_SECRET) {
  throw new Error("JWT_SECRET is missing");
}

app.use("/api/", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 200,
  standardHeaders: "draft-7",
  legacyHeaders: false
}));

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS posts (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS likes (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE(user_id, post_id)
    );

    CREATE TABLE IF NOT EXISTS comments (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      post_id BIGINT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
      content TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message TEXT NOT NULL,
      is_read BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMPTZ DEFAULT NOW()
    );
  `);
}

function createToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email },
    JWT_SECRET,
    { expiresIn: "7d" }
  );
}

async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ")
      ? header.slice(7)
      : "";

    if (!token) {
      return res.status(401).json({ error: "Login barbaachisa" });
    }

    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: "Token sirrii miti ykn yeroon isaa darbe" });
  }
}

app.get("/api/health", async (req, res) => {
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected" });
  } catch {
    res.status(503).json({ status: "error", database: "disconnected" });
  }
});

// REGISTER
app.post("/api/register", async (req, res) => {
  try {
    const name = String(req.body.name || "").trim();
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    if (name.length < 2 || !email.includes("@") || password.length < 8) {
      return res.status(400).json({
        error: "Maqaa, email sirrii fi password yoo xiqqaate qubee 8 galchi"
      });
    }

    const hash = await bcrypt.hash(password, 12);

    const result = await pool.query(
      `INSERT INTO users(name,email,password_hash)
       VALUES($1,$2,$3)
       RETURNING id,name,email,created_at`,
      [name, email, hash]
    );

    const user = result.rows[0];

    res.status(201).json({
      message: "Account uumame",
      token: createToken(user),
      user
    });
  } catch (error) {
    if (error.code === "23505") {
      return res.status(409).json({ error: "Email kanaan duraan account jira" });
    }
    console.error(error);
    res.status(500).json({ error: "Account uumuu hin dandeenye" });
  }
});

// LOGIN
app.post("/api/login", async (req, res) => {
  try {
    const email = String(req.body.email || "").trim().toLowerCase();
    const password = String(req.body.password || "");

    const result = await pool.query(
      "SELECT * FROM users WHERE email=$1",
      [email]
    );

    const user = result.rows[0];

    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: "Email ykn password dogoggora" });
    }

    res.json({
      message: "Login milkaa'e",
      token: createToken(user),
      user: {
        id: user.id,
        name: user.name,
        email: user.email
      }
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Login hin milkoofne" });
  }
});

// PROFILE
app.get("/api/me", authenticate, async (req, res) => {
  const result = await pool.query(
    "SELECT id,name,email,created_at FROM users WHERE id=$1",
    [req.user.id]
  );
  if (!result.rows[0]) return res.status(404).json({ error: "User hin jiru" });
  res.json(result.rows[0]);
});

// CREATE COMMUNITY POST (text only for now)
app.post("/api/posts", authenticate, async (req, res) => {
  try {
    const content = String(req.body.content || "").trim();

    if (!content || content.length > 5000) {
      return res.status(400).json({ error: "Barreeffama hanga qubee 5000 galchi" });
    }

    const result = await pool.query(
      `INSERT INTO posts(user_id,content)
       VALUES($1,$2)
       RETURNING id,user_id,content,created_at`,
      [req.user.id, content]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Post uumuu hin dandeenye" });
  }
});

// GET COMMUNITY POSTS
app.get("/api/posts", async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT p.id,p.content,p.created_at,u.id AS user_id,u.name,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) AS likes,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) AS comments
      FROM posts p JOIN users u ON u.id=p.user_id
      ORDER BY p.created_at DESC
      LIMIT 100
    `);
    res.json(result.rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Posts arguu hin dandeenye" });
  }
});

// LIKE / UNLIKE
app.post("/api/posts/:id/like", authenticate, async (req, res) => {
  try {
    const postId = Number(req.params.id);
    if (!Number.isSafeInteger(postId) || postId < 1) {
      return res.status(400).json({ error: "Post ID sirrii miti" });
    }

    const exists = await pool.query(
      "SELECT id FROM likes WHERE user_id=$1 AND post_id=$2",
      [req.user.id, postId]
    );

    if (exists.rows.length) {
      await pool.query(
        "DELETE FROM likes WHERE user_id=$1 AND post_id=$2",
        [req.user.id, postId]
      );
      return res.json({ liked: false });
    }

    await pool.query(
      "INSERT INTO likes(user_id,post_id) VALUES($1,$2) ON CONFLICT DO NOTHING",
      [req.user.id, postId]
    );

    res.json({ liked: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Like hin milkoofne" });
  }
});

// COMMENTS
app.post("/api/posts/:id/comments", authenticate, async (req, res) => {
  try {
    const postId = Number(req.params.id);
    const content = String(req.body.content || "").trim();

    if (!Number.isSafeInteger(postId) || postId < 1 || !content || content.length > 2000) {
      return res.status(400).json({ error: "Comment sirrii galchi" });
    }

    const result = await pool.query(
      `INSERT INTO comments(user_id,post_id,content)
       VALUES($1,$2,$3)
       RETURNING id,user_id,post_id,content,created_at`,
      [req.user.id, postId, content]
    );

    res.status(201).json(result.rows[0]);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Comment hin milkoofne" });
  }
});

app.get("/api/posts/:id/comments", async (req, res) => {
  try {
    const postId = Number(req.params.id);
    const result = await pool.query(
      `SELECT c.id,c.content,c.created_at,u.name
       FROM comments c JOIN users u ON u.id=c.user_id
       WHERE c.post_id=$1 ORDER BY c.created_at ASC`,
      [postId]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: "Comments arguu hin dandeenye" });
  }
});

// DELETE OWN POST
app.delete("/api/posts/:id", authenticate, async (req, res) => {
  try {
    const postId = Number(req.params.id);
    const result = await pool.query(
      "DELETE FROM posts WHERE id=$1 AND user_id=$2 RETURNING id",
      [postId, req.user.id]
    );

    if (!result.rowCount) {
      return res.status(404).json({ error: "Post hin argamne ykn kan kee miti" });
    }

    res.json({ message: "Post haqame" });
  } catch (error) {
    res.status(500).json({ error: "Post haquu hin dandeenye" });
  }
});

// NOTIFICATIONS
app.get("/api/notifications", authenticate, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id,message,is_read,created_at
       FROM notifications WHERE user_id=$1
       ORDER BY created_at DESC LIMIT 100`,
      [req.user.id]
    );
    res.json(result.rows);
  } catch (error) {
    res.status(500).json({ error: "Notifications arguu hin dandeenye" });
  }
});

// YOUTUBE SEARCH
app.get("/api/youtube", async (req, res) => {
  try {
    if (!process.env.YOUTUBE_API_KEY) {
      return res.status(503).json({ error: "YouTube API key hin qindaa'inne" });
    }

    const q = String(req.query.q || "").trim();
    const type = req.query.type === "live" ? "live" : "video";

    if (!q) return res.status(400).json({ error: "Search galchi" });

    const params = new URLSearchParams({
      part: "snippet",
      q,
      type: "video",
      maxResults: "20",
      key: process.env.YOUTUBE_API_KEY
    });

    if (type === "live") params.set("eventType", "live");

    const response = await fetch(
      "https://www.googleapis.com/youtube/v3/search?" + params
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(502).json({ error: "YouTube API request hin milkoofne" });
    }

    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "YouTube search dogoggora" });
  }
});

// FOOTBALL LIVE
app.get("/api/football/live", async (req, res) => {
  try {
    if (!process.env.FOOTBALL_API_KEY) {
      return res.status(503).json({ error: "Football API key hin qindaa'inne" });
    }

    const response = await fetch("https://v3.football.api-sports.io/fixtures?live=all", {
      headers: { "x-apisports-key": process.env.FOOTBALL_API_KEY }
    });

    const data = await response.json();

    if (!response.ok) {
      return res.status(502).json({ error: "Football API request hin milkoofne" });
    }

    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Football live dogoggora" });
  }
});

// FOOTBALL FIXTURES
app.get("/api/football/fixtures", async (req, res) => {
  try {
    if (!process.env.FOOTBALL_API_KEY) {
      return res.status(503).json({ error: "Football API key hin qindaa'inne" });
    }

    const date = String(req.query.date || "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: "Date akka YYYY-MM-DD galchi" });
    }

    const response = await fetch(
      "https://v3.football.api-sports.io/fixtures?date=" + encodeURIComponent(date),
      { headers: { "x-apisports-key": process.env.FOOTBALL_API_KEY } }
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(502).json({ error: "Fixtures arguun hin milkoofne" });
    }

    res.json(data);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Fixtures dogoggora" });
  }
});

// COMMUNITY GUIDELINES
app.get("/api/community-guidelines", (req, res) => {
  res.json({
    title: "INSTANT TIME Community Guidelines",
    rules: [
      "Namoota kabaji; arrabsoo fi doorsisa hin godhin.",
      "Oduu sobaa, gowwoomsaa fi spam hin maxxansin.",
      "Mirga abbaa suuraa, video fi muuziqaa kabaji.",
      "Jibba, miidhaa, doorsisa ykn seera cabsu hin babal'isin.",
      "Odeeffannoo dhuunfaa nama biraa hayyama malee hin maxxansin.",
      "Miidhaa argite report godhi."
    ]
  });
});

app.use((req, res) => {
  res.status(404).json({ error: "Fuulli barbaadde hin argamne" });
});

async function start() {
  await initializeDatabase();
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`INSTANT TIME server running on port ${PORT}`);
  });
}

start().catch(error => {
  console.error("Server startup failed:", error);
  process.exit(1);
});
