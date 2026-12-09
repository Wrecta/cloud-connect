
let token = localStorage.getItem("r_token");
let me = JSON.parse(localStorage.getItem("r_user") || "null");
let socket = null;
let currentUser = null;
let isRegister = false;
let onlineUsers = new Set();

const $ = id => document.getElementById(id);

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
      ...options.headers
    }
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "Request failed");
  }

  return data;
}

// AUTHENTICATION
$("toggleAuth").onclick = () => {
  isRegister = !isRegister;
  $("authButton").textContent = isRegister ? "Create Account" : "Login";
  $("toggleAuth").textContent = isRegister
    ? "Already have an account? Login"
    : "Create a new account";
  $("authError").textContent = "";
};

$("authForm").onsubmit = async e => {
  e.preventDefault();

  const username = $("username").value;
  const password = $("password").value;

  $("authError").textContent = "Please wait...";

  try {
    const data = await fetch(
      isRegister ? "/api/register" : "/api/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password })
      }
    );

    const result = await data.json();

    if (!data.ok) throw new Error(result.error);

    token = result.token;
    me = result.user;

    localStorage.setItem("r_token", token);
    localStorage.setItem("r_user", JSON.stringify(me));

    startApp();
  } catch (error) {
    $("authError").textContent = error.message;
  }
};

// LOGOUT
$("logoutButton").onclick = () => {
  if (socket) socket.disconnect();

  localStorage.removeItem("r_token");
  localStorage.removeItem("r_user");

  token = null;
  me = null;
  currentUser = null;

  $("appScreen").classList.add("hidden");
  $("appScreen").classList.remove("chat-open");
  $("authScreen").classList.remove("hidden");
};

// START APPLICATION

async function startApp() {
  if (!token || !me) return;

  try {
    me = await api("/api/profile");

    localStorage.setItem(
      "r_user",
      JSON.stringify(me)
    );

    $("authScreen").classList.add("hidden");
    $("appScreen").classList.remove("hidden");

    $("myUsername").textContent =
      "@" + me.username +
      " · " + (me.displayName || me.username);

    connectSocket();
    await loadUsers();

  } catch (error) {
    console.error("Startup error:", error);

    token = null;
    me = null;

    localStorage.removeItem("r_token");
    localStorage.removeItem("r_user");

    $("authScreen").classList.remove("hidden");
    $("appScreen").classList.add("hidden");
  }
}

// SOCKET.IO
function connectSocket() {
  if (socket) socket.disconnect();

  socket = io({
    auth: { token }
  });

  socket.on("connect_error", error => {
    console.log("Connection error:", error.message);
  });

  socket.on("message:new", message => {
    if (
      currentUser &&
      (message.senderId === currentUser.id ||
       message.receiverId === currentUser.id)
    ) {
      appendMessage(message);
    }

    loadUsers();
  });

  socket.on("typing:start", data => {
    if (!currentUser || currentUser.id !== data.userId) return;

    $("chatStatus").textContent =
      (data.username || "Someone") + " is typing...";
  });

  socket.on("typing:stop", data => {
    if (!currentUser || currentUser.id !== data.userId) return;
    updatePresence();
  });

  socket.on("messages:read", data => {
    if (!currentUser || currentUser.id !== data.userId) return;

    document.querySelectorAll(
      "#messages .message.mine .message-status"
    ).forEach(status => {
      status.classList.add("read");
      status.textContent = "✓✓ Read";
    });
  });

  socket.on("message:deleted-for-me", data => {
    const bubble = document.querySelector(
      '#messages [data-id="' + data.messageId + '"]'
    );
    if (bubble) bubble.remove();
    loadUsers();
  });

  socket.on("message:unsent", data => {
    const bubble = document.querySelector(
      '#messages [data-id="' + data.messageId + '"]'
    );

    if (bubble) {
      const text = bubble.querySelector(".message-text");
      if (text) text.textContent = "This message was unsent";

      const menu = bubble.querySelector(".message-menu");
      if (menu) {
        menu.replaceChildren();
        const deleteButton = document.createElement("button");
        deleteButton.type = "button";
        deleteButton.textContent = "Delete for me";
        deleteButton.onclick = () => deleteMessageForMe(data.messageId);
        menu.appendChild(deleteButton);
      }
    }

    loadUsers();
  });

  socket.on("presence:update", data => {
    if (data.online) {
      onlineUsers.add(data.userId);
    } else {
      onlineUsers.delete(data.userId);
    }

    updatePresence();
  });
}

// LOAD USERS AND CONVERSATIONS
async function loadUsers() {
  try {
    const q = $("searchInput").value.trim();

    const [users, conversations] = await Promise.all([
      api("/api/users?q=" + encodeURIComponent(q)),
      api("/api/conversations")
    ]);

    const recent = new Set(
      conversations.map(c => c.userId)
    );

    users.sort((a, b) => {
      return Number(recent.has(b.id)) -
             Number(recent.has(a.id));
    });

    renderUsers(users, conversations);
  } catch (error) {
    console.error(error);
  }
}

function setAvatar(element, user) {
  element.replaceChildren();

  const fallback = (user.username || "?")[0].toUpperCase();

  if (user.avatar && /^https?:\/\//i.test(user.avatar)) {
    const img = document.createElement("img");

    img.src = user.avatar;
    img.alt = user.displayName || user.username;

    img.onerror = () => {
      element.replaceChildren();
      element.textContent = fallback;
    };

    element.appendChild(img);
  } else {
    element.textContent = fallback;
  }
}

function renderUsers(users, conversations) {
  const list = $("userList");
  list.replaceChildren();

  const recentMessages = new Map(
    conversations.map(c => [c.userId, c.lastMessage])
  );

  users.forEach(user => {
    const item = document.createElement("div");
    item.className = "user-item";

    if (currentUser && currentUser.id === user.id) {
      item.classList.add("active");
    }

const avatar = document.createElement("div");
avatar.className = "avatar";

if (user.avatar) {
  avatar.style.backgroundImage = `url("${user.avatar}")`;
  avatar.style.backgroundSize = "cover";
  avatar.style.backgroundPosition = "center";
  avatar.textContent = "";
} else {
  avatar.textContent = user.username[0].toUpperCase();
}
    const info = document.createElement("div");
    info.className = "user-info";

    const name = document.createElement("strong");
    name.textContent = user.username;

    const last = document.createElement("small");
    last.textContent = recentMessages.get(user.id) || "Start a conversation";

info.append(name, last);

const unread = conversations.find(c => c.userId === user.id);

if (unread && unread.unreadCount > 0) {
  const badge = document.createElement("span");

  badge.className = "unread-badge";

  badge.textContent = unread.unreadCount > 99
    ? "99+"
    : unread.unreadCount;

  info.appendChild(badge);
}

  const status = document.createElement("div");
  status.className = "status-dot";
  status.style.visibility = onlineUsers.has(user.id)
    ? "visible"
    : "hidden";

  item.append(avatar, info, status);

  item.onclick = () => openChat(user);

  list.appendChild(item);
  });
}

// OPEN CONVERSATION
async function openChat(user) {
  currentUser = user;

  $("emptyChat").classList.add("hidden");
  $("chatPanel").classList.remove("hidden");
  $("appScreen").classList.add("chat-open");

  $("chatName").textContent = user.username;
  setAvatar($("chatAvatar"), user);
  const back = document.createElement("button");
  back.className = "back-button";
  back.textContent = "‹";
  back.onclick = () => {
    $("appScreen").classList.remove("chat-open");
    currentUser = null;
  };

  const header = document.querySelector(".chat-header");
  const oldBack = header.querySelector(".back-button");

  if (oldBack) oldBack.remove();
  header.prepend(back);

  updatePresence();

  $("messages").replaceChildren();

  try {
   const messages = await api("/api/messages/" + user.id);

await api("/api/messages/" + user.id + "/read", {
  method: "POST"
});
    if (!currentUser || currentUser.id !== user.id) return;

messages.forEach(appendMessage);
scrollMessages();
await loadUsers();
  } catch (error) {
    alert(error.message);
  }

  $("messageInput").focus();
}

// SHOW ONLINE STATUS
function updatePresence() {
  if (!currentUser) return;

  $("chatStatus").textContent =
    onlineUsers.has(currentUser.id) ? "● Online" : "Offline";
}

// DISPLAY MESSAGE
function appendMessage(message) {
  const box = $("messages");

  // Avoid duplicate messages
  if (box.querySelector('[data-id="' + message.id + '"]')) return;

  const bubble = document.createElement("div");

  bubble.className = "message " +
    (message.senderId === me.id ? "mine" : "theirs");

  bubble.dataset.id = message.id;

  const text = document.createElement("div");
  text.className = "message-text";
  text.textContent = message.unsent
    ? "This message was unsent"
    : message.text;

  const time = document.createElement("small");
  time.textContent = new Date(message.createdAt)
    .toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit"
    });

  bubble.append(text, time);

  if (message.senderId === me.id) {
    const status = document.createElement("small");
    status.className = "message-status" +
      (message.readAt ? " read" : "");
    status.textContent = message.readAt
      ? "✓✓ Read"
      : "✓ Sent";
    bubble.appendChild(status);
  }

  const menuButton = document.createElement("button");
  menuButton.type = "button";
  menuButton.className = "message-menu-button";
  menuButton.textContent = "⋯";
  menuButton.setAttribute("aria-label", "Message options");

  const menu = document.createElement("div");
  menu.className = "message-menu hidden";

  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.textContent = "Delete for me";
  deleteButton.onclick = () => deleteMessageForMe(message.id);

  menu.appendChild(deleteButton);

  if (message.senderId === me.id && !message.unsent) {
    const unsendButton = document.createElement("button");
    unsendButton.type = "button";
    unsendButton.textContent = "Unsend for everyone";
    unsendButton.onclick = () => unsendMessage(message.id);
    menu.appendChild(unsendButton);
  }

  menuButton.onclick = () => menu.classList.toggle("hidden");

  bubble.append(menuButton, menu);

  box.appendChild(bubble);
  scrollMessages();
}

async function deleteMessageForMe(messageId) {
  if (!confirm("Delete this message for you?")) return;

  try {
    await api("/api/messages/" + messageId + "/delete-for-me", {
      method: "POST"
    });

    const bubble = document.querySelector(
      '#messages [data-id="' + messageId + '"]'
    );
    if (bubble) bubble.remove();

    await loadUsers();
  } catch (error) {
    alert(error.message);
  }
}

async function unsendMessage(messageId) {
  if (!confirm("Unsend this message for everyone?")) return;

  try {
    await api("/api/messages/" + messageId + "/unsend", {
      method: "POST"
    });
  } catch (error) {
    alert(error.message);
  }
}

function scrollMessages() {
  $("messages").scrollTop = $("messages").scrollHeight;
}

// TYPING INDICATOR
$("messageInput").addEventListener("input", () => {
  if (!currentUser || !socket || !socket.connected) return;

  const receiverId = currentUser.id;

  if (window.typingTimer) {
    clearTimeout(window.typingTimer);
  }

  if (!window.isTyping) {
    window.isTyping = true;
    socket.emit("typing:start", { receiverId });
  }

  window.typingTimer = setTimeout(() => {
    socket.emit("typing:stop", { receiverId });
    window.isTyping = false;
  }, 1200);
});

// SEND MESSAGE
$("messageForm").onsubmit = (e) => {
  e.preventDefault();

  const text = $("messageInput").value.trim();

  if (!text || !currentUser || !socket || !socket.connected) {
    return;
  }

  if (window.typingTimer) {
    clearTimeout(window.typingTimer);
  }
  socket.emit("typing:stop", { receiverId: currentUser.id });
  window.isTyping = false;

  const recipient = currentUser.id;

  socket.emit("message:send", {
    receiverId: recipient,
    text
  }, result => {
    if (result.error) {
      alert(result.error);
      return;
    }

    $("messageInput").value = "";
    appendMessage(result.message);
    loadUsers();
  });
};

// SEARCH
$("searchInput").addEventListener("input", () => {
  clearTimeout(window.searchTimer);
  window.searchTimer = setTimeout(loadUsers, 250);
});

// AUTO LOGIN
if (token && me) {
  startApp();
}

// PROFILE EDITOR

$("editProfileButton").onclick = () => {
  $("profileName").value =
    me.displayName || me.username;

  $("profileBio").value = me.bio || "";
  $("profileAvatar").value = me.avatar || "";

  $("profileError").textContent = "";

  $("profileModal").classList.remove("hidden");
};

$("closeProfile").onclick = () => {
  $("profileModal").classList.add("hidden");
};

$("profileForm").onsubmit = async (e) => {
  e.preventDefault();

  $("profileError").textContent = "Saving...";

  try {
    const updated = await api("/api/profile", {
      method: "PUT",
      body: JSON.stringify({
        displayName: $("profileName").value,
        bio: $("profileBio").value,
        avatar: $("profileAvatar").value
      })
    });

    me = updated.user;

    localStorage.setItem(
      "r_user",
      JSON.stringify(me)
    );

$("myUsername").textContent =
  "@" + me.username +
  " · " + (me.displayName || me.username);

    $("profileModal").classList.add("hidden");

    alert("Profile updated successfully!");

  } catch (error) {
    $("profileError").textContent = error.message;
  }
};
