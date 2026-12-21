
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Database = require("better-sqlite3");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const rateLimit = require("express-rate-limit");

const app = express();
const PORT = process.env.PORT || 3000;
const SECRET = process.env.JWT_SECRET;

if (!SECRET || SECRET.length < 32) {
  throw new Error("Set a strong JWT_SECRET in .env");
}

const db = new Database("instant-time.db");
db.pragma("journal_mode = WAL");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  country TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  text TEXT,
  media TEXT,
  media_type TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS likes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  post_id INTEGER NOT NULL,
  UNIQUE(user_id, post_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  post_id INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  message TEXT NOT NULL,
  seen INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
`);

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));

app.use("/api", rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 150
}));

const uploadDir = path.join(__dirname, "uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

app.use("/uploads", express.static(uploadDir));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, Date.now() + "-" +
      Math.random().toString(36).slice(2) + ext);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = [
      "image/jpeg", "image/png", "image/webp",
      "video/mp4", "video/webm"
    ];
    cb(null, allowed.includes(file.mimetype));
  }
});

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7) : "";

  try {
    if (!token) throw new Error("No token");
    req.user = jwt.verify(token, SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Please login first." });
  }
}

function makeToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email },
    SECRET,
    { expiresIn: "7d" }
  );
}

// REGISTER
app.post("/api/register", async (req, res) => {
  try {
    const { name, country, email, password } = req.body;

    if (!name || !country || !email || !password) {
      return res.status(400).json({ error: "Fill all fields." });
    }

    if (password.length < 10) {
      return res.status(400).json({
        error: "Password must be at least 10 characters."
      });
    }

    const hash = await bcrypt.hash(password, 12);

    const result = db.prepare(`
      INSERT INTO users (name, country, email, password)
      VALUES (?, ?, ?, ?)
    `).run(name.trim(), country.trim(), email.toLowerCase(), hash);

    const user = {
      id: result.lastInsertRowid,
      name,
      country,
      email
    };

    res.json({
      message: "Account created.",
      token: makeToken(user),
      user
    });
  } catch (error) {
    if (String(error).includes("UNIQUE")) {
      return res.status(409).json({ error: "Email already exists." });
    }
    res.status(500).json({ error: "Registration failed." });
  }
});

// LOGIN
app.post("/api/login", async (req, res) => {
  const { email, password } = req.body;

  const user = db.prepare(
    "SELECT * FROM users WHERE email = ?"
  ).get(String(email || "").toLowerCase());

  if (!user || !(await bcrypt.compare(password || "", user.password))) {
    return res.status(401).json({ error: "Incorrect email or password." });
  }

  res.json({
    token: makeToken(user),
    user: {
      id: user.id,
      name: user.name,
      country: user.country,
      email: user.email
    }
  });
});

// CURRENT PROFILE
app.get("/api/me", auth, (req, res) => {
  const user = db.prepare(`
    SELECT id, name, country, email, created_at
    FROM users WHERE id = ?
  `).get(req.user.id);

  res.json(user);
});

// CREATE POST
app.post("/api/posts", auth, upload.single("media"), (req, res) => {
  const text = String(req.body.text || "").trim();

  if (!text && !req.file) {
    return res.status(400).json({ error: "Write or upload something." });
  }

  const media = req.file ? "/uploads/" + req.file.filename : null;
  const type = req.file
    ? req.file.mimetype.startsWith("video/") ? "video" : "image"
    : null;

  const result = db.prepare(`
    INSERT INTO posts (user_id, text, media, media_type)
    VALUES (?, ?, ?, ?)
  `).run(req.user.id, text, media, type);

  res.json({
    message: "Post published.",
    id: result.lastInsertRowid
  });
});

// GET POSTS
app.get("/api/posts", (req, res) => {
  const posts = db.prepare(`
    SELECT p.id, p.text, p.media, p.media_type,
      p.created_at, u.name, u.country,
      (SELECT COUNT(*) FROM likes l WHERE l.post_id=p.id) AS likes,
      (SELECT COUNT(*) FROM comments c WHERE c.post_id=p.id) AS comments
    FROM posts p
    JOIN users u ON u.id = p.user_id
    ORDER BY p.id DESC LIMIT 100
  `).all();

  res.json(posts);
});

// LIKE / UNLIKE
app.post("/api/posts/:id/like", auth, (req, res) => {
  const postId = Number(req.params.id);
  const post = db.prepare("SELECT id FROM posts WHERE id=?").get(postId);

  if (!post) return res.status(404).json({ error: "Post not found." });

  const existing = db.prepare(
    "SELECT id FROM likes WHERE user_id=? AND post_id=?"
  ).get(req.user.id, postId);

  if (existing) {
    db.prepare("DELETE FROM likes WHERE id=?").run(existing.id);
    return res.json({ liked: false });
  }

  db.prepare(
    "INSERT INTO likes (user_id, post_id) VALUES (?, ?)"
  ).run(req.user.id, postId);

  res.json({ liked: true });
});

// COMMENTS
app.get("/api/posts/:id/comments", (req, res) => {
  const comments = db.prepare(`
    SELECT c.id, c.text, c.created_at, u.name
    FROM comments c JOIN users u ON u.id=c.user_id
    WHERE c.post_id=? ORDER BY c.id DESC
  `).all(Number(req.params.id));

  res.json(comments);
});

app.post("/api/posts/:id/comments", auth, (req, res) => {
  const text = String(req.body.text || "").trim();

  if (!text || text.length > 1000) {
    return res.status(400).json({ error: "Invalid comment." });
  }

  db.prepare(`
    INSERT INTO comments (user_id, post_id, text)
    VALUES (?, ?, ?)
  `).run(req.user.id, Number(req.params.id), text);

  res.json({ message: "Comment added." });
});

// DELETE OWN POST
app.delete("/api/posts/:id", auth, (req, res) => {
  const post = db.prepare(
    "SELECT * FROM posts WHERE id=? AND user_id=?"
  ).get(Number(req.params.id), req.user.id);

  if (!post) return res.status(404).json({ error: "Post not found." });

  db.prepare("DELETE FROM likes WHERE post_id=?").run(post.id);
  db.prepare("DELETE FROM comments WHERE post_id=?").run(post.id);
  db.prepare("DELETE FROM posts WHERE id=?").run(post.id);

  if (post.media) {
    const file = path.join(uploadDir, path.basename(post.media));
    if (fs.existsSync(file)) fs.unlinkSync(file);
  }

  res.json({ message: "Post deleted." });
});

// NOTIFICATIONS
app.get("/api/notifications", auth, (req, res) => {
  const items = db.prepare(`
    SELECT * FROM notifications
    WHERE user_id=? ORDER BY id DESC LIMIT 50
  `).all(req.user.id);

  res.json(items);
});

// YOUTUBE SEARCH
app.get("/api/youtube", async (req, res) => {
  try {
    if (!process.env.YOUTUBE_API_KEY) {
      return res.status(503).json({ error: "YouTube API key missing." });
    }

    const q = String(req.query.q || "world news").slice(0, 100);
    const type = req.query.type === "live" ? "video" : "video";

    const params = new URLSearchParams({
      part: "snippet",
      q,
      type,
      maxResults: "20",
      key: process.env.YOUTUBE_API_KEY
    });

    if (req.query.type === "live") {
      params.set("eventType", "live");
    }

    const response = await fetch(
      "https://www.googleapis.com/youtube/v3/search?" + params
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        error: data.error?.message || "YouTube request failed."
      });
    }

    res.json(data.items || []);
  } catch {
    res.status(500).json({ error: "YouTube service unavailable." });
  }
});

// FOOTBALL LIVE FIXTURES
app.get("/api/football/live", async (req, res) => {
  try {
    if (!process.env.FOOTBALL_API_KEY) {
      return res.status(503).json({ error: "Football API key missing." });
    }

    const response = await fetch(
      "https://v3.football.api-sports.io/fixtures?live=all",
      {
        headers: {
          "x-apisports-key": process.env.FOOTBALL_API_KEY
        }
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        error: "Football API request failed."
      });
    }

    res.json(data.response || []);
  } catch {
    res.status(500).json({ error: "Football service unavailable." });
  }
});

// FOOTBALL FIXTURES BY DATE
app.get("/api/football/fixtures", async (req, res) => {
  try {
    if (!process.env.FOOTBALL_API_KEY) {
      return res.status(503).json({ error: "Football API key missing." });
    }

    const date = String(req.query.date || new Date().toISOString().slice(0,10));

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: "Use date YYYY-MM-DD." });
    }

    const response = await fetch(
      "https://v3.football.api-sports.io/fixtures?date=" + date,
      {
        headers: {
          "x-apisports-key": process.env.FOOTBALL_API_KEY
        }
      }
    );

    const data = await response.json();
    res.json(data.response || []);
  } catch {
    res.status(500).json({ error: "Could not load fixtures." });
  }
});

// HOME PAGE
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.listen(PORT, () => {
  console.log("INSTANT TIME running on port " + PORT);
});
