
require("dotenv").config();

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});
const fs = require("fs");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const SECRET = process.env.JWT_SECRET;

if (!SECRET) {
  throw new Error("JWT_SECRET is missing from .env");
}

app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

let db = {
  users: [],
  messages: []
};

async function loadDB() {
  const usersResult = await pool.query(
    `SELECT * FROM users`
  );

  const messagesResult = await pool.query(
    `SELECT * FROM messages`
  );

  db.users = usersResult.rows.map(user => ({
    ...user,
    createdAt: Number(user.createdAt)
  }));

  db.messages = messagesResult.rows.map(message => ({
    ...message,
    createdAt: Number(message.createdAt),
    readAt: message.readAt == null
      ? null
      : Number(message.readAt),
    unsentAt: message.unsentAt == null
      ? null
      : Number(message.unsentAt),
    deletedFor: message.deletedFor || []
  }));

  console.log("Neon database loaded!");
}

async function saveDB() {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    await client.query("DELETE FROM messages");
    await client.query("DELETE FROM users");

    for (const user of db.users) {
      await client.query(
        `INSERT INTO users
        (id, username, password, "createdAt",
         "displayName", bio, avatar)
        VALUES ($1,$2,$3,$4,$5,$6,$7)`,
        [
          user.id,
          user.username,
          user.password,
          user.createdAt,
          user.displayName ?? null,
          user.bio ?? null,
          user.avatar ?? null
        ]
      );
    }

    for (const message of db.messages) {
      await client.query(
        `INSERT INTO messages
        (id, "senderId", "receiverId", text,
         "createdAt", "readAt", "deletedFor",
         unsent, "unsentAt")
        VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)`,
        [
          message.id,
          message.senderId,
          message.receiverId,
          message.text ?? "",
          message.createdAt,
          message.readAt ?? null,
          JSON.stringify(message.deletedFor ?? []),
          message.unsent ?? false,
          message.unsentAt ?? null
        ]
      );
    }

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName || user.username,
    bio: user.bio || "",
    avatar: user.avatar || ""
  };
}
function makeToken(user) {
  return jwt.sign(
    { id: user.id },
    SECRET,
    { expiresIn: "7d" }
  );
}

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : "";

  try {
    const data = jwt.verify(token, SECRET);
    const user = db.users.find(u => u.id === data.id);

    if (!user) {
      return res.status(401).json({ error: "Account not found" });
    }

    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

// GET MY PROFILE
app.get("/api/profile", auth, (req, res) => {
  res.json(publicUser(req.user));
});

// UPDATE PROFILE
app.put("/api/profile", auth, async (req, res) => {
  const displayName = String(req.body.displayName || "").trim();
  const bio = String(req.body.bio || "").trim();
  const avatar = String(req.body.avatar || "").trim();

  if (displayName.length < 1 || displayName.length > 30) {
    return res.status(400).json({
      error: "Display name must be 1-30 characters"
    });
  }

  if (bio.length > 160) {
    return res.status(400).json({
      error: "Bio must not exceed 160 characters"
    });
  }

  if (
    avatar &&
    (!/^https?:\/\//i.test(avatar) || avatar.length > 500)
  ) {
    return res.status(400).json({
      error: "Avatar must be a valid HTTP or HTTPS URL"
    });
  }

  req.user.displayName = displayName;
  req.user.bio = bio;
  req.user.avatar = avatar;

await saveDB();

  res.json({
    success: true,
    user: publicUser(req.user)
  });
});

// REGISTER
app.post("/api/register", async (req, res) => {
  try {
    const username = String(req.body.username || "")
      .trim()
      .toLowerCase();

    const password = String(req.body.password || "");

    if (!/^[a-z0-9_]{3,20}$/.test(username)) {
      return res.status(400).json({
        error: "Username must be 3-20 characters (letters, numbers, underscore)"
      });
    }

    if (password.length < 8 || password.length > 72) {
      return res.status(400).json({
        error: "Password must be 8-72 characters"
      });
    }

    if (db.users.some(u => u.username === username)) {
      return res.status(409).json({
        error: "Username already exists"
      });
    }

    const user = {
      id: require("crypto").randomUUID(),
      username,
      password: await bcrypt.hash(password, 12),
      createdAt: Date.now()
    };

    db.users.push(user);
    await saveDB();

    res.json({
      token: makeToken(user),
      user: publicUser(user)
    });
  } catch (error) {
    res.status(500).json({ error: "Registration failed" });
  }
});

// LOGIN
app.post("/api/login", async (req, res) => {
  const username = String(req.body.username || "")
    .trim()
    .toLowerCase();

  const password = String(req.body.password || "");

  const user = db.users.find(u => u.username === username);

  if (!user || !(await bcrypt.compare(password, user.password))) {
    return res.status(401).json({
      error: "Incorrect username or password"
    });
  }

  res.json({
    token: makeToken(user),
    user: publicUser(user)
  });
});

// SEARCH USERS
app.get("/api/users", auth, (req, res) => {
  const q = String(req.query.q || "").toLowerCase();

  const users = db.users
    .filter(u =>
      u.id !== req.user.id &&
      u.username.includes(q)
    )
    .slice(0, 30)
    .map(publicUser);

  res.json(users);
});


// GET CONVERSATIONS
app.get("/api/conversations", auth, (req, res) => {
  const conversations = new Map();

  db.messages.forEach(m => {
    if (
      m.senderId !== req.user.id &&
      m.receiverId !== req.user.id
    ) return;

    const otherId = m.senderId === req.user.id
      ? m.receiverId
      : m.senderId;

    const old = conversations.get(otherId);

    if (!old || old.createdAt < m.createdAt) {
      conversations.set(otherId, {
        userId: otherId,
        lastMessage: m.text,
        createdAt: m.createdAt
      });
    }
  });

  const result = [...conversations.values()]
    .map(c => {
      const user = db.users.find(u => u.id === c.userId);

      const unreadCount = db.messages.filter(m =>
        m.senderId === c.userId &&
        m.receiverId === req.user.id &&
        !m.readAt
      ).length;

      return {
        ...c,
        unreadCount,
        user: user ? publicUser(user) : null
      };
    })
    .filter(c => c.user)
    .sort((a, b) => b.createdAt - a.createdAt);

  res.json(result);
});

// MARK MESSAGES AS READ
app.post("/api/messages/:userId/read", auth, async (req, res) => {
  const otherId = req.params.userId;

  db.messages.forEach(m => {
    if (
      m.senderId === otherId &&
      m.receiverId === req.user.id &&
      !m.readAt
    ) {
      m.readAt = Date.now();
    }
  });

  await saveDB();

  io.to("user:" + otherId).emit("messages:read", {
    userId: req.user.id
  });

  res.json({ success: true });
});

// GET PRIVATE MESSAGES
app.get("/api/messages/:userId", auth, (req, res) => {
  const other = db.users.find(u => u.id === req.params.userId);

  if (!other) {
    return res.status(404).json({ error: "User not found" });
  }

  const messages = db.messages.filter(m =>
    (
      (m.senderId === req.user.id && m.receiverId === other.id) ||
      (m.senderId === other.id && m.receiverId === req.user.id)
    ) &&
    !(m.deletedFor || []).includes(req.user.id)
  );

  res.json(messages.slice(-200));
});

// DELETE MESSAGE FOR ME
app.post("/api/messages/:messageId/delete-for-me", auth, async (req, res) => {
  const message = db.messages.find(m => m.id === req.params.messageId);

  if (!message ||
      (message.senderId !== req.user.id &&
       message.receiverId !== req.user.id)) {
    return res.status(404).json({ error: "Message not found" });
  }

  if (!Array.isArray(message.deletedFor)) message.deletedFor = [];

  if (!message.deletedFor.includes(req.user.id)) {
    message.deletedFor.push(req.user.id);
  }

  await saveDB();

  io.to("user:" + req.user.id).emit("message:deleted-for-me", {
    messageId: message.id
  });

  res.json({ success: true });
});

// UNSEND MESSAGE FOR EVERYONE
app.post("/api/messages/:messageId/unsend", auth, async (req, res) => {
  const message = db.messages.find(m => m.id === req.params.messageId);

  if (!message || message.senderId !== req.user.id) {
    return res.status(403).json({
      error: "Only the sender can unsend this message"
    });
  }

  if (!message.unsent) {
    message.unsent = true;
    message.unsentAt = Date.now();
    message.text = "";
    await saveDB();
  }

  const update = {
    messageId: message.id,
    unsent: true,
    text: "This message was unsent"
  };

  io.to("user:" + message.senderId)
    .to("user:" + message.receiverId)
    .emit("message:unsent", update);

  res.json({ success: true });
});

// SOCKET AUTHENTICATION
const online = new Map();

io.use((socket, next) => {
  try {
    const token = socket.handshake.auth.token;
    const data = jwt.verify(token, SECRET);
    const user = db.users.find(u => u.id === data.id);

    if (!user) return next(new Error("Unauthorized"));

    socket.user = publicUser(user);
    next();
  } catch {
    next(new Error("Unauthorized"));
  }
});

io.on("connection", socket => {
  const user = socket.user;
  const room = "user:" + user.id;

  socket.join(room);

  if (!online.has(user.id)) {
    online.set(user.id, new Set());
  }

  online.get(user.id).add(socket.id);

  io.emit("presence:update", {
    userId: user.id,
    online: true
  });

  socket.on("typing:start", ({ receiverId } = {}) => {
    if (!receiverId || receiverId === user.id) return;
    if (!db.users.some(u => u.id === receiverId)) return;

    io.to("user:" + receiverId).emit("typing:start", {
      userId: user.id,
      username: user.username
    });
  });

  socket.on("typing:stop", ({ receiverId } = {}) => {
    if (!receiverId || receiverId === user.id) return;

    io.to("user:" + receiverId).emit("typing:stop", {
      userId: user.id
    });
  });

    socket.on("message:send", async ({ receiverId, text }, callback) => {
    const reply = typeof callback === "function"
      ? callback
      : () => {};

    if (typeof text !== "string" || !text.trim() || text.length > 2000) {
      return reply({ error: "Message must be 1-2000 characters" });
    }

    const receiver = db.users.find(u => u.id === receiverId);

    if (!receiver || receiver.id === user.id) {
      return reply({ error: "Invalid recipient" });
    }

    const message = {
      id: require("crypto").randomUUID(),
      senderId: user.id,
      receiverId: receiver.id,
      text: text.trim(),
      createdAt: Date.now()
    };

    await saveDB();

    io.to("user:" + user.id)
      .to("user:" + receiver.id)
      .emit("message:new", message);

    reply({ success: true, message });
  });

  socket.on("disconnect", () => {
    const sockets = online.get(user.id);

    if (sockets) {
      sockets.delete(socket.id);

      if (sockets.size === 0) {
        online.delete(user.id);

        io.emit("presence:update", {
          userId: user.id,
          online: false
        });
      }
    }
  });
});

async function startServer() {
  await loadDB();

  server.listen(PORT, "0.0.0.0", () => {
    console.log("--------------------------------");
    console.log(" CLOUD CONNECT SERVER STARTED");
    console.log("--------------------------------");
    console.log("Local: http://localhost:" + PORT);
  });
}

startServer().catch(error => {
  console.error("Server startup failed:", error);
  process.exit(1);
});
