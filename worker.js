
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization"
};

function response(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" }
  });
}

async function hashPassword(password, saltHex) {
  const salt = saltHex
    ? Uint8Array.from(saltHex.match(/.{2}/g).map(x => parseInt(x, 16)))
    : crypto.getRandomValues(new Uint8Array(16));

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const bits = await crypto.subtle.deriveBits({
    name: "PBKDF2",
    salt,
    iterations: 150000,
    hash: "SHA-256"
  }, key, 256);

  const hash = Array.from(new Uint8Array(bits))
    .map(x => x.toString(16).padStart(2, "0")).join("");

  return {
    salt: Array.from(salt).map(x => x.toString(16).padStart(2, "0")).join(""),
    hash
  };
}

async function signToken(user, secret) {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }))
    .replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");

  const payload = btoa(JSON.stringify({
    sub: String(user.id),
    email: user.email,
    exp: Math.floor(Date.now() / 1000) + 86400
  })).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");

  const data = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const signature = await crypto.subtle.sign(
    "HMAC", key, new TextEncoder().encode(data)
  );

  const sig = btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");

  return `${data}.${sig}`;
}

async function authenticate(request, env) {
  const token = request.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token) return null;

  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(env.JWT_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );

    const sig = Uint8Array.from(
      atob(parts[2].replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - parts[2].length % 4) % 4)),
      c => c.charCodeAt(0)
    );

    const valid = await crypto.subtle.verify(
      "HMAC", key, sig, new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    if (!valid) return null;

    const payload = JSON.parse(atob(
      parts[1].replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - parts[1].length % 4) % 4)
    ));

    if (payload.exp < Math.floor(Date.now() / 1000)) return null;
    return await env.DB.prepare(
      "SELECT id, full_name, email, country FROM users WHERE id = ?"
    ).bind(payload.sub).first();
  } catch {
    return null;
  }
}

async function handle(request, env) {
  if (request.method === "OPTIONS") {
    return new Response(null, { headers: CORS_HEADERS });
  }

  if (!env.DB || !env.JWT_SECRET) {
    return response({ error: "Database or JWT secret is not configured." }, 500);
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method;

  let body = {};
  if (["POST", "PUT", "PATCH"].includes(method)) {
    try {
      body = await request.json();
    } catch {
      return response({ error: "Invalid JSON body." }, 400);
    }
  }

  try {
    // HEALTH CHECK
    if (path === "/" && method === "GET") {
      return response({
        app: "INSTANT TIME",
        slogan: "THE WORLD IN REAL TIME",
        status: "Backend running"
      });
    }

    // REGISTER
    if (path === "/api/auth/register" && method === "POST") {
      const fullName = String(body.fullName || "").trim();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const country = String(body.country || "").trim();

      if (!fullName || !email || password.length < 10) {
        return response({
          error: "Full name, valid email and password of at least 10 characters are required."
        }, 400);
      }

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return response({ error: "Invalid email address." }, 400);
      }

      const existing = await env.DB.prepare(
        "SELECT id FROM users WHERE email = ?"
      ).bind(email).first();

      if (existing) return response({ error: "Email already registered." }, 409);

      const secured = await hashPassword(password);

      const result = await env.DB.prepare(`
        INSERT INTO users (full_name, email, password_hash, password_salt, country, created_at)
        VALUES (?, ?, ?, ?, ?, datetime('now'))
      `).bind(fullName, email, secured.hash, secured.salt, country).run();

      return response({
        message: "Account created. Email verification must be completed when email service is connected.",
        userId: result.meta.last_row_id
      }, 201);
    }

    // LOGIN
    if (path === "/api/auth/login" && method === "POST") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");

      const user = await env.DB.prepare(
        "SELECT * FROM users WHERE email = ?"
      ).bind(email).first();

      if (!user) return response({ error: "Invalid email or password." }, 401);

      const secured = await hashPassword(password, user.password_salt);
      if (secured.hash !== user.password_hash) {
        return response({ error: "Invalid email or password." }, 401);
      }

      const token = await signToken(user, env.JWT_SECRET);
      return response({
        message: "Login successful.",
        token,
        user: {
          id: user.id,
          fullName: user.full_name,
          email: user.email,
          country: user.country
        }
      });
    }

    const user = await authenticate(request, env);

    // PROFILE
    if (path === "/api/auth/me" && method === "GET") {
      if (!user) return response({ error: "Unauthorized." }, 401);
      return response({ user });
    }

    // CREATE POST
    if (path === "/api/posts" && method === "POST") {
      if (!user) return response({ error: "Login required." }, 401);

      const content = String(body.content || "").trim();
      if (!content || content.length > 10000) {
        return response({ error: "Post must contain 1–10000 characters." }, 400);
      }

      const result = await env.DB.prepare(`
        INSERT INTO posts (user_id, content, created_at)
        VALUES (?, ?, datetime('now'))
      `).bind(user.id, content).run();

      return response({ message: "Post created.", postId: result.meta.last_row_id }, 201);
    }

    // LIST POSTS
    if (path === "/api/posts" && method === "GET") {
      const posts = await env.DB.prepare(`
        SELECT p.id, p.content, p.created_at,
               u.id AS user_id, u.full_name,
               (SELECT COUNT(*) FROM likes l WHERE l.post_id = p.id) AS likes_count,
               (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id) AS comments_count
        FROM posts p
        JOIN users u ON u.id = p.user_id
        ORDER BY p.id DESC LIMIT 50
      `).all();

      return response({ posts: posts.results });
    }

    // LIKE POST
    if (path.match(/^\/api\/posts\/\d+\/like$/) && method === "POST") {
      if (!user) return response({ error: "Login required." }, 401);

      const postId = Number(path.split("/")[3]);
      const post = await env.DB.prepare(
        "SELECT id FROM posts WHERE id = ?"
      ).bind(postId).first();

      if (!post) return response({ error: "Post not found." }, 404);

      await env.DB.prepare(`
        INSERT OR IGNORE INTO likes (post_id, user_id, created_at)
        VALUES (?, ?, datetime('now'))
      `).bind(postId, user.id).run();

      return response({ message: "Post liked." });
    }

    // UNLIKE POST
    if (path.match(/^\/api\/posts\/\d+\/like$/) && method === "DELETE") {
      if (!user) return response({ error: "Login required." }, 401);
      const postId = Number(path.split("/")[3]);

      await env.DB.prepare(
        "DELETE FROM likes WHERE post_id = ? AND user_id = ?"
      ).bind(postId, user.id).run();

      return response({ message: "Like removed." });
    }

    // COMMENT
    if (path.match(/^\/api\/posts\/\d+\/comments$/) && method === "POST") {
      if (!user) return response({ error: "Login required." }, 401);

      const postId = Number(path.split("/")[3]);
      const content = String(body.content || "").trim();

      if (!content || content.length > 2000) {
        return response({ error: "Comment must contain 1–2000 characters." }, 400);
      }

      const post = await env.DB.prepare(
        "SELECT id FROM posts WHERE id = ?"
      ).bind(postId).first();

      if (!post) return response({ error: "Post not found." }, 404);

      const result = await env.DB.prepare(`
        INSERT INTO comments (post_id, user_id, content, created_at)
        VALUES (?, ?, ?, datetime('now'))
      `).bind(postId, user.id, content).run();

      return response({ message: "Comment added.", commentId: result.meta.last_row_id }, 201);
    }

    // LIST COMMENTS
    if (path.match(/^\/api\/posts\/\d+\/comments$/) && method === "GET") {
      const postId = Number(path.split("/")[3]);
      const comments = await env.DB.prepare(`
        SELECT c.id, c.content, c.created_at, u.full_name
        FROM comments c JOIN users u ON u.id = c.user_id
        WHERE c.post_id = ? ORDER BY c.id ASC
      `).bind(postId).all();

      return response({ comments: comments.results });
    }

    // DELETE OWN POST
    if (path.match(/^\/api\/posts\/\d+$/) && method === "DELETE") {
      if (!user) return response({ error: "Login required." }, 401);
      const postId = Number(path.split("/")[3]);

      const result = await env.DB.prepare(
        "DELETE FROM posts WHERE id = ? AND user_id = ?"
      ).bind(postId, user.id).run();

      if (!result.meta.changes) {
        return response({ error: "Post not found or not yours." }, 404);
      }

      return response({ message: "Post deleted." });
    }

    // NOTIFICATIONS
    if (path === "/api/notifications" && method === "GET") {
      if (!user) return response({ error: "Login required." }, 401);

      const notifications = await env.DB.prepare(`
        SELECT id, type, message, is_read, created_at
        FROM notifications
        WHERE user_id = ? ORDER BY id DESC LIMIT 50
      `).bind(user.id).all();

      return response({ notifications: notifications.results });
    }

    return response({ error: "API route not found." }, 404);

  } catch (error) {
    console.error("API error:", error);
    return response({ error: "Server error. Check Worker logs." }, 500);
  }
}

export default {
  async fetch(request, env) {
    return handle(request, env);
  }
};
