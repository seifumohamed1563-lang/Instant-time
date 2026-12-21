
const contentList = document.getElementById("contentList");
const sectionTitle = document.getElementById("sectionTitle");
const searchInput = document.getElementById("searchInput");

const demoContent = {
  news: [
    ["World News", "Global news and international updates."],
    ["Technology", "Discover the latest technology developments."],
    ["Science", "Explore science and innovation around the world."]
  ],
  videos: [
    ["Latest Videos", "Watch interesting videos from around the world."]
  ],
  shorts: [
    ["Short Videos", "Discover short-form video content."]
  ],
  sports: [
    ["Football", "Football news, fixtures and match results."],
    ["Other Sports", "Updates from sports around the world."]
  ],
  live: [
    ["Live TV", "Authorized live television streams will appear here."]
  ]
};

let currentSection = "news";
let notifications = ["Welcome to INSTANT TIME!"];
let account = JSON.parse(localStorage.getItem("instantTimeAccount") || "null");

function showContent(section, search = "") {
  currentSection = section;
  sectionTitle.textContent =
    section.charAt(0).toUpperCase() + section.slice(1);

  const items = demoContent[section] || [];
  const filtered = items.filter(item =>
    (item[0] + " " + item[1]).toLowerCase().includes(search.toLowerCase())
  );

  contentList.innerHTML = "";

  if (!filtered.length) {
    contentList.innerHTML = "<p>No matching content found.</p>";
    return;
  }

  filtered.forEach(item => {
    const card = document.createElement("article");
    card.className = "content-card";

    const title = document.createElement("h3");
    title.textContent = item[0];

    const description = document.createElement("p");
    description.textContent = item[1];

    const like = document.createElement("button");
    like.textContent = "♡ Like 0";

    let liked = false;
    like.addEventListener("click", () => {
      liked = !liked;
      like.textContent = liked ? "♥ Liked 1" : "♡ Like 0";
    });

    const share = document.createElement("button");
    share.textContent = "Share";
    share.addEventListener("click", async () => {
      const shareText = item[0] + " - " + item[1];

      if (navigator.share) {
        try {
          await navigator.share({ title: item[0], text: shareText });
        } catch (error) {
          console.log("Share cancelled");
        }
      } else {
        await navigator.clipboard.writeText(shareText);
        alert("Content copied!");
      }
    });

    card.append(title, description, like, share);
    contentList.appendChild(card);
  });
}

document.querySelectorAll(".nav button").forEach(button => {
  button.addEventListener("click", () => {
    showContent(button.dataset.section);
  });
});

document.getElementById("searchBtn").addEventListener("click", () => {
  showContent(currentSection, searchInput.value);
});

searchInput.addEventListener("keydown", event => {
  if (event.key === "Enter") {
    showContent(currentSection, searchInput.value);
  }
});

document.getElementById("signupForm").addEventListener("submit", event => {
  event.preventDefault();

  const user = {
    name: document.getElementById("fullName").value.trim(),
    country: document.getElementById("country").value.trim(),
    age: document.getElementById("age").value,
    email: document.getElementById("email").value.trim()
  };

  const password = document.getElementById("password").value;

  if (password.length < 8) {
    document.getElementById("authMessage").textContent =
      "Password must contain at least 8 characters.";
    return;
  }

  account = user;
  localStorage.setItem("instantTimeAccount", JSON.stringify(user));

  notifications.unshift("Welcome, " + user.name + "!");

  document.getElementById("authMessage").textContent =
    "Demo account created successfully!";

  updateProfile();
});

function updateProfile() {
  const profileInfo = document.getElementById("profileInfo");

  if (account) {
    profileInfo.textContent =
      "Name: " + account.name +
      " | Country: " + account.country +
      " | Age: " + account.age +
      " | Email: " + account.email;
  } else {
    profileInfo.textContent = "You are not logged in.";
  }
}

document.getElementById("profileBtn").addEventListener("click", () => {
  document.getElementById("profileSection").classList.toggle("hidden");
  updateProfile();
});

document.getElementById("notificationBtn").addEventListener("click", () => {
  const section = document.getElementById("notificationsSection");
  section.classList.toggle("hidden");

  document.getElementById("notificationList").textContent =
    notifications.join(" | ");
});

document.getElementById("logoutBtn").addEventListener("click", () => {
  account = null;
  localStorage.removeItem("instantTimeAccount");
  updateProfile();
  document.getElementById("authMessage").textContent = "You have logged out.";
});

updateProfile();
showContent("news");
