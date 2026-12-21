
const API = "/api";
let token = localStorage.getItem("instant_token") || "";
let currentUser = null;

function headers() {
  return token ? { Authorization: "Bearer " + token } : {};
}

async function request(url, options = {}) {
  const response = await fetch(API + url, {
    ...options,
    headers: {
      ...headers(),
      ...(options.body instanceof FormData
        ? {} : { "Content-Type": "application/json" }),
      ...(options.headers || {})
    }
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Request failed");
  }

  return data;
}

function showPage(id) {
  document.querySelectorAll(".page").forEach(page => {
    page.classList.add("hidden");
  });

  document.getElementById(id).classList.remove("hidden");

  if (id === "videos") loadYouTube("videos", "world news");
  if (id === "shorts") loadYouTube("shorts", "shorts");
  if (id === "live") loadYouTube("live", "live news");
  if (id === "football") loadFootball();
  if (id === "community") loadPosts();
  if (id === "account") loadProfile();
}

document.querySelectorAll("[data-page]").forEach(button => {
  button.addEventListener("click", () => {
    showPage(button.dataset.page);
  });
});

document.getElementById("notifyBtn").onclick = () => {
  showPage("notifications");
};

// REGISTER
document.getElementById("registerForm").onsubmit = async event => {
  event.preventDefault();

  const message = document.getElementById("registerMessage");

  try {
    const data = await request("/register", {
      method: "POST",
      body: JSON.stringify({
        name: document.getElementById("regName").value,
        country: document.getElementById("regCountry").value,
        email: document.getElementById("regEmail").value,
        password: document.getElementById("regPassword").value
      })
    });

    token = data.token;
    localStorage.setItem("instant_token", token);
    message.textContent = "Account created successfully!";
    await loadProfile();
  } catch (error) {
    message.textContent = error.message;
  }
};

// LOGIN
document.getElementById("loginForm").onsubmit = async event => {
  event.preventDefault();

  const message = document.getElementById("loginMessage");

  try {
    const data = await request("/login", {
      method: "POST",
      body: JSON.stringify({
        email: document.getElementById("loginEmail").value,
        password: document.getElementById("loginPassword").value
      })
    });

    token = data.token;
    localStorage.setItem("instant_token", token);
    message.textContent = "Login successful!";
    await loadProfile();
  } catch (error) {
    message.textContent = error.message;
  }
};

// PROFILE
async function loadProfile() {
  if (!token) {
    document.getElementById("registerPanel").classList.remove("hidden");
    document.getElementById("profilePanel").classList.add("hidden");
    return;
  }

  try {
    currentUser = await request("/me");

    document.getElementById("registerPanel").classList.add("hidden");
    document.getElementById("profilePanel").classList.remove("hidden");

    document.getElementById("profileInfo").textContent =
      currentUser.name + " | " +
      currentUser.country + " | " +
      currentUser.email;
  } catch {
    token = "";
    localStorage.removeItem("instant_token");
    document.getElementById("registerPanel").classList.remove("hidden");
    document.getElementById("profilePanel").classList.add("hidden");
  }
}

// LOGOUT
document.getElementById("logoutBtn").onclick = () => {
  token = "";
  currentUser = null;
  localStorage.removeItem("instant_token");
  loadProfile();
  alert("You have logged out.");
};

// YOUTUBE
async function loadYouTube(section, query) {
  const container = document.getElementById(
    section === "live" ? "liveResults" :
    section === "shorts" ? "shortResults" : "videoResults"
  );

  container.textContent = "Loading videos...";

  try {
    const items = await request(
      "/youtube?q=" + encodeURIComponent(query) +
      (section === "live" ? "&type=live" : "")
    );

    container.innerHTML = "";

    if (!items.length) {
      container.textContent = "No videos found.";
      return;
    }

    items.forEach(item => {
      const videoId = item.id?.videoId;
      if (!videoId) return;

      const card = document.createElement("article");
      card.className = "card";

      const title = document.createElement("h3");
      title.textContent = item.snippet.title;

      const image = document.createElement("img");
      image.src = item.snippet.thumbnails?.medium?.url || "";
      image.alt = item.snippet.title;

      const channel = document.createElement("p");
      channel.textContent = item.snippet.channelTitle;

      const player = document.createElement("iframe");
      player.src = "https://www.youtube-nocookie.com/embed/" +
        encodeURIComponent(videoId);
      player.title = item.snippet.title;
      player.loading = "lazy";
      player.allow =
        "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
      player.allowFullscreen = true;

      const link = document.createElement("a");
      link.href = "https://www.youtube.com/watch?v=" + videoId;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = "Open on YouTube";

      card.append(image, title, channel, player, link);
      container.appendChild(card);
    });
  } catch (error) {
    container.textContent = error.message;
  }
}

// SEARCH
document.getElementById("searchBtn").onclick = () => {
  const q = document.getElementById("searchInput").value.trim();

  if (!q) return alert("Write something to search.");

  showPage("videos");
  loadYouTube("videos", q);
};

document.getElementById("searchInput").addEventListener("keydown", event => {
  if (event.key === "Enter") {
    document.getElementById("searchBtn").click();
  }
});

// FOOTBALL
async function loadFootball() {
  const container = document.getElementById("footballResults");
  container.textContent = "Loading football scores...";

  try {
    const matches = await request("/football/live");
    container.innerHTML = "";

    if (!matches.length) {
      container.textContent = "No live football matches at this time.";
      return;
    }

    matches.forEach(match => {
      const card = document.createElement("article");
      card.className = "card";

      const league = document.createElement("p");
      league.textContent = match.league.name;

      const home = document.createElement("h3");
      home.textContent = match.teams.home.name;

      const score = document.createElement("h2");
      score.textContent =
        match.goals.home + " - " + match.goals.away;

      const away = document.createElement("h3");
      away.textContent = match.teams.away.name;

      const status = document.createElement("p");
      status.textContent =
        match.fixture.status.long + " | " +
        (match.fixture.status.elapsed ?? "") + " min";

      card.append(league, home, score, away, status);
      container.appendChild(card);
    });
  } catch (error) {
    container.textContent = error.message;
  }
}

document.getElementById("loadFootball").onclick = loadFootball;

// CREATE COMMUNITY POST
document.getElementById("publishBtn").onclick = async () => {
  if (!token) {
    alert("Please create an account or login first.");
    showPage("account");
    return;
  }

  const text = document.getElementById("postText").value.trim();
  const file = document.getElementById("postMedia").files[0];
  const message = document.getElementById("postMessage");

  const form = new FormData();
  form.append("text", text);

  if (file) form.append("media", file);

  try {
    await request("/posts", {
      method: "POST",
      body: form
    });

    message.textContent = "Your post has been published!";
    document.getElementById("postText").value = "";
    document.getElementById("postMedia").value = "";
    loadPosts();
  } catch (error) {
    message.textContent = error.message;
  }
};

// LOAD COMMUNITY POSTS
async function loadPosts() {
  const container = document.getElementById("postResults");
  container.textContent = "Loading posts...";

  try {
    const posts = await request("/posts");
    container.innerHTML = "";

    if (!posts.length) {
      container.textContent = "No posts yet. Be the first to post!";
      return;
    }

    posts.forEach(post => {
      const card = document.createElement("article");
      card.className = "post";

      const author = document.createElement("h3");
      author.textContent = post.name + " · " + post.country;

      const text = document.createElement("p");
      text.textContent = post.text || "";

      card.append(author, text);

      if (post.media) {
        let media;

        if (post.media_type === "video") {
          media = document.createElement("video");
          media.controls = true;
        } else {
          media = document.createElement("img");
          media.alt = "Post image";
        }

        media.src = post.media;
        card.appendChild(media);
      }

      const like = document.createElement("button");
      like.textContent = "♥ Like " + post.likes;

      like.onclick = async () => {
        if (!token) return alert("Login to like posts.");

        try {
          await request("/posts/" + post.id + "/like", {
            method: "POST",
            body: JSON.stringify({})
          });
          loadPosts();
        } catch (error) {
          alert(error.message);
        }
      };

      const commentInput = document.createElement("input");
      commentInput.placeholder = "Write a comment...";

      const commentButton = document.createElement("button");
      commentButton.textContent = "Comment";

      commentButton.onclick = async () => {
        if (!token) return alert("Login to comment.");

        try {
          await request("/posts/" + post.id + "/comments", {
            method: "POST",
            body: JSON.stringify({ text: commentInput.value })
          });
          commentInput.value = "";
          alert("Comment added.");
        } catch (error) {
          alert(error.message);
        }
      };

      const share = document.createElement("button");
      share.textContent = "Share";

      share.onclick = async () => {
        const url = location.origin + "/#post-" + post.id;

        if (navigator.share) {
          try {
            await navigator.share({
              title: "INSTANT TIME",
              text: post.text || "See this post",
              url
            });
          } catch {}
        } else {
          await navigator.clipboard.writeText(url);
          alert("Post link copied.");
        }
      };

      card.append(like, commentInput, commentButton, share);
      container.appendChild(card);
    });
  } catch (error) {
    container.textContent = error.message;
  }
}

// INITIAL LOAD
loadProfile();
showPage("home");
