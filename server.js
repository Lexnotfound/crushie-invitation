const express = require("express");
const { Pool } = require("pg");
const crypto = require("crypto");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

const requiredEnv = ["DATABASE_URL", "ADMIN_PASSWORD", "SESSION_SECRET"];
for (const key of requiredEnv) {
  if (!process.env[key]) {
    console.error(`Missing required environment variable: ${key}`);
    process.exit(1);
  }
}
if (process.env.ADMIN_PASSWORD.length < 12) {
  console.error("ADMIN_PASSWORD must be at least 12 characters.");
  process.exit(1);
}
if (process.env.SESSION_SECRET.length < 32) {
  console.error("SESSION_SECRET must be at least 32 characters.");
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === "disable" ? false : { rejectUnauthorized: false }
});

app.disable("x-powered-by");
app.use(express.json({ limit: "10kb" }));
app.use(express.static(path.join(__dirname, "public")));

const COOKIE_NAME = "coffee_admin_session";
const SESSION_TTL_SECONDS = 60 * 60 * 8;
const loginAttempts = new Map();

function safeEqual(a, b) {
  const aBuf = Buffer.from(String(a));
  const bBuf = Buffer.from(String(b));
  return aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf);
}

function sign(value) {
  return crypto.createHmac("sha256", process.env.SESSION_SECRET).update(value).digest("hex");
}

function makeSessionToken() {
  const payload = Buffer.from(JSON.stringify({
    admin: true,
    expires: Date.now() + SESSION_TTL_SECONDS * 1000
  })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function isAuthenticated(req, res, next) {
  const cookies = Object.fromEntries(
    (req.headers.cookie || "").split(";").map(part => {
      const index = part.indexOf("=");
      return index < 0 ? ["", ""] : [
        part.slice(0, index).trim(),
        decodeURIComponent(part.slice(index + 1).trim())
      ];
    }).filter(pair => pair[0])
  );

  const token = cookies[COOKIE_NAME];
  if (!token || !token.includes(".")) {
    return res.status(401).json({ error: "Please log in." });
  }

  const [payload, signature] = token.split(".");
  if (!safeEqual(signature || "", sign(payload))) {
    return res.status(401).json({ error: "Invalid session." });
  }

  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (session.admin !== true || session.expires < Date.now()) {
      return res.status(401).json({ error: "Session expired." });
    }
    next();
  } catch {
    return res.status(401).json({ error: "Invalid session." });
  }
}

async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS invitation_replies (
      id BIGSERIAL PRIMARY KEY,
      answer TEXT NOT NULL CHECK (answer = 'YES'),
      no_attempts INTEGER NOT NULL DEFAULT 0,
      preferred_time VARCHAR(100),
      note VARCHAR(300),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}

app.post("/api/replies", async (req, res) => {
  const answer = req.body && req.body.answer;
  const noAttempts = Number(req.body && req.body.noAttempts);
  const preferredTime = String((req.body && req.body.time) || "").trim().slice(0, 100);
  const note = String((req.body && req.body.note) || "").trim().slice(0, 300);

  if (answer !== "YES") {
    return res.status(400).json({ error: "Invalid answer." });
  }
  if (!Number.isInteger(noAttempts) || noAttempts < 0 || noAttempts > 10000) {
    return res.status(400).json({ error: "Invalid submission." });
  }

  try {
    await pool.query(
      `INSERT INTO invitation_replies (answer, no_attempts, preferred_time, note)
       VALUES ($1, $2, $3, $4)`,
      ["YES", noAttempts, preferredTime || null, note || null]
    );
    res.status(201).json({ ok: true });
  } catch (error) {
    console.error("Saving reply failed:", error);
    res.status(500).json({ error: "Could not save your reply." });
  }
});

app.post("/api/admin/login", (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const attempts = loginAttempts.get(ip) || { count: 0, resetAt: now + 15 * 60 * 1000 };

  if (now > attempts.resetAt) {
    attempts.count = 0;
    attempts.resetAt = now + 15 * 60 * 1000;
  }
  if (attempts.count >= 10) {
    return res.status(429).json({ error: "Too many attempts. Try again in 15 minutes." });
  }

  const supplied = String((req.body && req.body.password) || "");
  if (!safeEqual(supplied, process.env.ADMIN_PASSWORD)) {
    attempts.count += 1;
    loginAttempts.set(ip, attempts);
    return res.status(401).json({ error: "Incorrect password." });
  }

  loginAttempts.delete(ip);
  const secure = process.env.NODE_ENV === "production";
  res.setHeader("Set-Cookie",
    `${COOKIE_NAME}=${encodeURIComponent(makeSessionToken())}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${SESSION_TTL_SECONDS}${secure ? "; Secure" : ""}`
  );
  res.json({ ok: true });
});

app.post("/api/admin/logout", (req, res) => {
  const secure = process.env.NODE_ENV === "production";
  res.setHeader("Set-Cookie",
    `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${secure ? "; Secure" : ""}`
  );
  res.json({ ok: true });
});

app.get("/api/admin/replies", isAuthenticated, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, answer, no_attempts, preferred_time, note, created_at
       FROM invitation_replies ORDER BY created_at DESC LIMIT 200`
    );
    res.json({ replies: result.rows });
  } catch (error) {
    console.error("Reading replies failed:", error);
    res.status(500).json({ error: "Could not load replies." });
  }
});

app.get("/health", (req, res) => res.json({ ok: true }));

initializeDatabase()
  .then(() => {
    app.listen(PORT, "0.0.0.0", () => {
      console.log(`Coffee invitation server listening on port ${PORT}`);
    });
  })
  .catch(error => {
    console.error("Database initialization failed:", error);
    process.exit(1);
  });
