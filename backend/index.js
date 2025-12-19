// server/index.js
const path = require("path");
const express = require("express");
const cors = require("cors");
const cookieParser = require("cookie-parser");
const bcrypt = require("bcrypt");
const { nanoid } = require("nanoid");
const { URL } = require("url");
const http = require("http");
const https = require("https");
const rateLimit = require("express-rate-limit");
const db = require("./db");

const app = express();
const PORT = process.env.PORT || 3001;

// =====================
// SECURITY MIDDLEWARE
// =====================

// Production CORS: Allow your frontend domain and localhost for development
const allowedOrigins = [
  "https://your-frontend.pages.dev", // Your Cloudflare Pages URL
  "http://localhost:3000",
  "http://localhost:5173", // Vite dev server
  "http://127.0.0.1:3000",
  "http://127.0.0.1:5173"
];

app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests with no origin (like mobile apps, curl)
      if (!origin) return callback(null, true);
      
      if (allowedOrigins.indexOf(origin) !== -1) {
        return callback(null, true);
      } else {
        // Check if it's a localhost origin
        try {
          const u = new URL(origin);
          const isLocalhost = u.hostname === "localhost" || u.hostname === "127.0.0.1";
          if (isLocalhost) {
            return callback(null, true);
          }
        } catch (e) {
          return callback(new Error("Not allowed by CORS"), false);
        }
        
        return callback(new Error("Not allowed by CORS"), false);
      }
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-CSRF-Token", "X-Bootstrap-Key"]
  })
);

app.use(express.json({ limit: "8mb" }));
app.use(cookieParser());

// =====================
// RATE LIMITS
// =====================
const loginLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "TOO_MANY_REQUESTS", message: "Too many login attempts, please try again later." }
});

const pwChangeLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
});

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
});

// =====================
// HELPERS
// =====================
function setSessionCookie(res, sid) {
  const isProduction = process.env.NODE_ENV === "production";
  
  res.cookie("sid", sid, {
    httpOnly: true,
    sameSite: isProduction ? "none" : "lax",
    secure: isProduction,
    maxAge: 1000 * 60 * 60 * 24 * 7, // 7 days
    path: "/"
  });
}

function requireLocalhost(req, res, next) {
  const ip = req.socket.remoteAddress || "";
  const isLocal =
    ip === "127.0.0.1" ||
    ip === "::1" ||
    ip.startsWith("::ffff:127.0.0.1");
  if (!isLocal) return res.status(403).json({ error: "ADMIN_LOCAL_ONLY" });
  next();
}

function auth(req, res, next) {
  const sid = req.cookies.sid;
  if (!sid) return res.status(401).json({ error: "NOT_AUTH" });

  const row = db
    .prepare(
      `
      SELECT s.id as sid, s.user_id, s.csrf_token,
             u.username, u.role, u.is_disabled, u.balance_egp, u.last_seen_at, u.chat_muted
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.id=?
    `
    )
    .get(sid);

  if (!row) return res.status(401).json({ error: "SESSION_INVALID" });
  if (row.is_disabled) return res.status(403).json({ error: "DISABLED" });

  req.user = {
    id: row.user_id,
    username: row.username,
    role: row.role,
    balance_egp: Number(row.balance_egp || 0),
    chat_muted: Number(row.chat_muted || 0),
  };
  req.session = { sid: row.sid, csrf_token: row.csrf_token };

  // Presence: update last_seen_at (used for online/offline in admin)
  try {
    db.prepare("UPDATE users SET last_seen_at=? WHERE id=?").run(Date.now(), row.user_id);
  } catch {}

  next();
}

function requireAdmin(req, res, next) {
  if (req.user.role !== "admin")
    return res.status(403).json({ error: "ADMIN_ONLY" });
  next();
}

function csrfProtect(req, res, next) {
  const method = req.method.toUpperCase();
  const isStateChanging = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
  if (!isStateChanging) return next();

  const token = req.get("x-csrf-token");
  if (!token) return res.status(403).json({ error: "CSRF_MISSING" });
  if (token !== req.session.csrf_token)
    return res.status(403).json({ error: "CSRF_INVALID" });

  next();
}

// ---------------------
// Small HTTP(S) GET helper (no extra deps)
// ---------------------
function httpGet(urlStr, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(new Error("BAD_URL")); }

    const lib = u.protocol === "https:" ? https : (u.protocol === "http:" ? http : null);
    if (!lib) return reject(new Error("BAD_PROTOCOL"));

    const req = lib.request(
      u,
      {
        method: "GET",
        headers: {
          "User-Agent": "D3S-Portal/1.0",
          "Accept": "application/json,text/plain,*/*",
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (d) => chunks.push(d));
        res.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          resolve({ statusCode: res.statusCode || 0, headers: res.headers || {}, body });
        });
      }
    );

    req.on("error", reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error("TIMEOUT"));
    });
    req.end();
  });
}

function extractOtpCodes(any) {
  const out = [];
  const seen = new Set();

  const addFromText = (txt) => {
    const s = String(txt || "");
    const re = /\b(\d{4,8})\b/g;
    let m;
    while ((m = re.exec(s))) {
      const code = m[1];
      if (!seen.has(code)) {
        seen.add(code);
        out.push(code);
      }
    }
  };

  const walk = (v) => {
    if (v == null) return;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      addFromText(v);
      return;
    }
    if (Array.isArray(v)) return v.forEach(walk);
    if (typeof v === "object") {
      for (const k of Object.keys(v)) walk(v[k]);
    }
  };

  walk(any);
  return out;
}

// Cooldown rule
function cooldownMinutesForStrikes(strikes) {
  if (strikes < 5) return 1;
  return Math.floor(strikes / 5) * 5;
}

// Update user balance based on OTP credits
function updateUserBalance(userId) {
  try {
    // Calculate total unpaid credits for this user
    const totalRow = db.prepare(`
      SELECT COALESCE(SUM(e.price_egp), 0) as total
      FROM otp_credits c
      JOIN otp_events e ON e.id = c.otp_event_id
      WHERE c.user_id = ? AND c.is_paid = 0
    `).get(userId);
    
    const newBalance = Number(totalRow.total || 0);
    
    // Update user's balance
    db.prepare("UPDATE users SET balance_egp = ? WHERE id = ?").run(newBalance, userId);
    
    return newBalance;
  } catch (error) {
    console.error("Error updating user balance:", error);
    return 0;
  }
}

// Check if any user already has credit for this OTP
function isOtpAlreadyCredited(numberId, otpCode) {
  try {
    const existing = db.prepare(`
      SELECT 1 FROM otp_credits c
      JOIN otp_events e ON e.id = c.otp_event_id
      WHERE e.number_id = ? AND e.otp_code = ?
    `).get(numberId, otpCode);
    
    return !!existing;
  } catch (error) {
    console.error("Error checking OTP credit status:", error);
    return false;
  }
}

// Check if OTP has been received from this number before (tracker)
function isOtpReceivedBefore(numberId, otpCode) {
  try {
    const existing = db.prepare(`
      SELECT 1 FROM number_otp_tracker 
      WHERE number_id = ? AND otp_code = ?
    `).get(numberId, otpCode);
    
    return !!existing;
  } catch (error) {
    return false;
  }
}

// =====================
// OTP CLEANUP FUNCTIONS
// =====================
function cleanupOrphanedOtpEvents() {
  try {
    // Find OTP events without credits
    const orphanedEvents = db.prepare(`
      SELECT e.id, e.number_id, e.otp_code
      FROM otp_events e
      LEFT JOIN otp_credits c ON c.otp_event_id = e.id
      WHERE c.id IS NULL
    `).all();
    
    console.log(`Found ${orphanedEvents.length} orphaned OTP events to clean up`);
    
    for (const event of orphanedEvents) {
      // Delete the orphaned event
      db.prepare("DELETE FROM otp_events WHERE id = ?").run(event.id);
      console.log(`Cleaned up orphaned OTP event ${event.id} for number ${event.number_id}, OTP ${event.otp_code}`);
    }
    
    return orphanedEvents.length;
  } catch (error) {
    console.error("Error cleaning up orphaned OTP events:", error);
    return 0;
  }
}

// =====================
// BOOTSTRAP FIRST ADMIN
// =====================
app.post("/bootstrap/admin", loginLimiter, async (req, res) => {
  const bootstrapKey = process.env.ADMIN_BOOTSTRAP_KEY;
  if (!bootstrapKey) return res.status(403).json({ error: "BOOTSTRAP_DISABLED" });

  const provided = req.get("x-bootstrap-key");
  if (!provided || provided !== bootstrapKey)
    return res.status(403).json({ error: "BAD_BOOTSTRAP_KEY" });

  const existingAdmin = db
    .prepare("SELECT id FROM users WHERE role='admin' LIMIT 1")
    .get();
  if (existingAdmin)
    return res.status(409).json({ error: "ADMIN_ALREADY_EXISTS" });

  const { username, password } = req.body || {};
  if (!username || !password)
    return res.status(400).json({ error: "missing" });

  const password_hash = await bcrypt.hash(password, 12);
  db.prepare(
    "INSERT INTO users (username, password_hash, role) VALUES (?,?, 'admin')"
  ).run(username, password_hash);

  res.json({ ok: true });
});

// =====================
// AUTH
// =====================
app.post("/auth/login", loginLimiter, async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: "missing" });

  const user = db.prepare("SELECT * FROM users WHERE username=?").get(username);
  if (!user) return res.status(401).json({ error: "bad_login" });
  if (user.is_disabled) return res.status(403).json({ error: "DISABLED" });

  const now = Date.now();
  const WINDOW_MS = 60 * 60 * 1000;

  let throttle = db
    .prepare("SELECT * FROM login_throttle WHERE user_id=?")
    .get(user.id);

  if (!throttle) {
    db.prepare(
      `
      INSERT INTO login_throttle (user_id, strikes, window_started_at, next_allowed_at, updated_at)
      VALUES (?,?,?,?,?)
    `
    ).run(user.id, 0, now, 0, now);
    throttle = { strikes: 0, window_started_at: now, next_allowed_at: 0 };
  }

  if (now - throttle.window_started_at > WINDOW_MS) {
    db.prepare(
      `
      UPDATE login_throttle
      SET strikes=?, window_started_at=?, next_allowed_at=?, updated_at=?
      WHERE user_id=?
    `
    ).run(0, now, 0, now, user.id);

    throttle = { strikes: 0, window_started_at: now, next_allowed_at: 0 };
  }

  if (throttle.next_allowed_at && now < throttle.next_allowed_at) {
    const wait_ms = throttle.next_allowed_at - now;
    return res.status(429).json({
      error: "COOLDOWN",
      wait_ms,
      wait_minutes: Math.ceil(wait_ms / 60000),
      next_allowed_at: throttle.next_allowed_at,
    });
  }

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: "bad_login" });

  const new_strikes = (throttle.strikes || 0) + 1;
  const cooldownMin = cooldownMinutesForStrikes(new_strikes);
  const new_next_allowed_at = now + cooldownMin * 60 * 1000;

  db.prepare(
    `
    UPDATE login_throttle
    SET strikes=?, window_started_at=?, next_allowed_at=?, updated_at=?
    WHERE user_id=?
  `
  ).run(new_strikes, throttle.window_started_at, new_next_allowed_at, now, user.id);

  // Single-device: delete old sessions
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(user.id);

  const sid = nanoid(32);
  const csrf = nanoid(32);

  db.prepare("INSERT INTO sessions (id, user_id, csrf_token) VALUES (?,?,?)").run(
    sid,
    user.id,
    csrf
  );
  setSessionCookie(res, sid);

  res.json({
    ok: true,
    username: user.username,
    role: user.role,
    csrf_token: csrf,
    next_allowed_at: new_next_allowed_at,
    cooldown_minutes_until_next_login: cooldownMin,
  });
});

app.post("/auth/logout", auth, csrfProtect, (req, res) => {
  db.prepare("DELETE FROM sessions WHERE id=?").run(req.session.sid);
  res.clearCookie("sid");
  res.json({ ok: true });
});

// =====================
// CUSTOMER ROUTES
// =====================
app.get("/me", auth, (req, res) => {
  res.json({
    ok: true,
    username: req.user.username,
    role: req.user.role,
    balance_egp: req.user.balance_egp,
  });
});

// Balance (EGP)
app.get("/account/balance", auth, (req, res) => {
  res.json({ ok: true, balance_egp: req.user.balance_egp });
});

app.get("/dashboard", auth, (req, res) => {
  res.json({ ok: true, message: `Welcome ${req.user.username}!` });
});

// Get user's OTP list (with price, number, date, otp code)
app.get("/account/otp-list", auth, (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT 
        e.id,
        e.otp_code,
        e.price_egp,
        e.created_at,
        n.phone,
        s.name as service_name,
        ct.name as country_name,
        r.code as range_code,
        c.is_paid,
        c.credited_at,
        c.paid_at
      FROM otp_events e
      JOIN otp_credits c ON c.otp_event_id = e.id
      LEFT JOIN numbers n ON n.id = e.number_id
      LEFT JOIN services s ON s.id = e.service_id
      LEFT JOIN countries ct ON ct.id = e.country_id
      LEFT JOIN ranges r ON r.id = e.range_id
      WHERE c.user_id = ?
      ORDER BY e.created_at DESC
      LIMIT 100
    `).all(req.user.id);

    // Format the response
    const formattedRows = rows.map(row => ({
      id: row.id,
      otp_code: row.otp_code,
      price_egp: Number(row.price_egp || 0),
      created_at: row.created_at,
      phone: row.phone || "Unknown",
      service_name: row.service_name || "Unknown",
      country_name: row.country_name || "Unknown",
      range_code: row.range_code || "Unknown",
      is_paid: Boolean(row.is_paid),
      credited_at: row.credited_at,
      paid_at: row.paid_at,
      date_formatted: new Date(Number(row.created_at || 0)).toLocaleString()
    }));

    // Get total earned
    const totalRow = db.prepare(`
      SELECT COALESCE(SUM(e.price_egp), 0) as total
      FROM otp_events e
      JOIN otp_credits c ON c.otp_event_id = e.id
      WHERE c.user_id = ? AND c.is_paid = 0
    `).get(req.user.id);

    const total = Number(totalRow.total || 0);

    res.json({
      ok: true,
      otps: formattedRows,
      total_earnings: total,
      total_count: formattedRows.length
    });
  } catch (error) {
    console.error("Error fetching OTP list:", error);
    res.status(500).json({ error: "SERVER_ERROR" });
  }
});

// Change password
app.post(
  "/account/change-password",
  auth,
  csrfProtect,
  pwChangeLimiter,
  async (req, res) => {
    const { current_password, new_password } = req.body || {};
    if (!current_password || !new_password)
      return res.status(400).json({ error: "missing" });

    if (String(new_password).length < 8)
      return res.status(400).json({ error: "WEAK_PASSWORD" });

    const user = db
      .prepare("SELECT id, password_hash FROM users WHERE id=?")
      .get(req.user.id);
    if (!user) return res.status(401).json({ error: "NOT_AUTH" });

    const ok = await bcrypt.compare(current_password, user.password_hash);
    if (!ok) return res.status(401).json({ error: "WRONG_CURRENT_PASSWORD" });

    const new_hash = await bcrypt.hash(new_password, 12);
    db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(
      new_hash,
      req.user.id
    );

    // Force logout everywhere
    db.prepare("DELETE FROM sessions WHERE user_id=?").run(req.user.id);

    res.json({ ok: true });
  }
);

// =====================
// OTP NUMBER API (CUSTOMER)
// =====================

// Services with how many numbers are still available
app.get("/numbers/services", auth, (req, res) => {
  const rows = db
    .prepare(
      `
      SELECT s.id, s.name,
             COALESCE(SUM(
               CASE
                 WHEN n.is_active=1
                  AND n.assigned_to_user_id IS NULL
                  AND c.is_active=1
                  AND r.is_active=1
                 THEN 1 ELSE 0
               END
             ),0) AS available
      FROM services s
      LEFT JOIN countries c ON c.service_id = s.id
      LEFT JOIN ranges   r ON r.country_id = c.id
      LEFT JOIN numbers  n ON n.range_id = r.id
      WHERE s.is_active=1
      GROUP BY s.id
      ORDER BY s.sort_order, s.name
    `
    )
    .all();

  res.json({ ok: true, services: rows });
});

// Countries for a given service + counts (sum of active ranges)
app.get("/numbers/countries", auth, (req, res) => {
  const serviceId = Number(req.query.service_id || 0);
  if (!serviceId) return res.status(400).json({ error: "missing" });

  const rows = db
    .prepare(
      `
      SELECT c.id, c.name, c.iso2,
             COALESCE(SUM(
               CASE
                 WHEN n.is_active=1
                  AND n.assigned_to_user_id IS NULL
                  AND r.is_active=1
                 THEN 1 ELSE 0
               END
             ),0) AS available
      FROM countries c
      LEFT JOIN ranges  r ON r.country_id = c.id
      LEFT JOIN numbers n ON n.range_id = r.id
      WHERE c.service_id=? AND c.is_active=1
      GROUP BY c.id
      ORDER BY c.name
    `
    )
    .all(serviceId);

  res.json({ ok: true, countries: rows });
});

// Ranges for a given country + price + available
app.get("/numbers/ranges", auth, (req, res) => {
  const countryId = Number(req.query.country_id || 0);
  if (!countryId) return res.status(400).json({ error: "missing" });

  const rows = db
    .prepare(
      `
      SELECT
        r.id,
        r.code,
        r.price_egp,
        r.is_active,
        COALESCE(SUM(
          CASE
            WHEN n.is_active=1 AND n.assigned_to_user_id IS NULL
            THEN 1 ELSE 0
          END
        ),0) AS available
      FROM ranges r
      LEFT JOIN numbers n ON n.range_id = r.id
      WHERE r.country_id=? AND r.is_active=1
      GROUP BY r.id
      ORDER BY r.code
    `
    )
    .all(countryId);

  res.json({ ok: true, ranges: rows });
});

// Get current active number for logged-in user (includes range + price)
app.get("/numbers/active", auth, (req, res) => {
  const row = db
    .prepare(
      `
      SELECT
        n.id,
        n.phone,
        n.assigned_at,
        COALESCE(n.otp_status,'pending') as otp_status,
        s.name  AS service_name,
        c.name  AS country_name,
        c.iso2  AS country_code,
        r.id    AS range_id,
        r.code  AS range_code,
        r.price_egp AS price_egp
      FROM numbers n
      JOIN services s ON s.id = n.service_id
      JOIN countries c ON c.id = n.country_id
      JOIN ranges r ON r.id = n.range_id
      WHERE n.assigned_to_user_id=?
      ORDER BY n.assigned_at DESC
      LIMIT 1
    `
    )
    .get(req.user.id);

  if (!row) return res.json({ ok: true, number: null });

  res.json({
    ok: true,
    number: {
      id: row.id,
      phone: row.phone,
      service_name: row.service_name,
      country_name: row.country_name,
      country_code: row.country_code,
      range_id: row.range_id,
      range_code: row.range_code,
      range_label: row.range_code,
      price_egp: Number(row.price_egp || 0),
      otp_status: row.otp_status,
      has_otp: row.otp_status !== 'pending' && row.otp_status !== null,
      active_for_minutes: null,
    },
  });
});

// Real OTP check with credit tracking and duplicate prevention
app.get("/otp/check", auth, async (req, res) => {
  try {
    // Get current active number for user
    const row = db.prepare(`
      SELECT
        n.id AS number_id,
        n.phone,
        n.service_id,
        n.country_id,
        n.range_id,
        COALESCE(n.otp_status,'pending') as otp_status,
        r.sms_api_url,
        r.price_egp
      FROM numbers n
      JOIN ranges r ON r.id = n.range_id
      WHERE n.assigned_to_user_id=?
      ORDER BY n.assigned_at DESC
      LIMIT 1
    `).get(req.user.id);

    if (!row) return res.status(404).json({ error: "NO_ACTIVE_NUMBER" });

    // If OTP is already found and not 'pending', return it
    if (row.otp_status && row.otp_status !== 'pending') {
      // Check if this user already has credit for this OTP
      const userCredit = db.prepare(`
        SELECT 1 FROM otp_credits c
        JOIN otp_events e ON e.id = c.otp_event_id
        WHERE e.number_id = ? AND e.otp_code = ? AND c.user_id = ?
      `).get(row.number_id, row.otp_status, req.user.id);
      
      return res.json({
        ok: true,
        phone: row.phone,
        provider_status: 200,
        picked_code: row.otp_status,
        has_otp: true,
        previous_status: row.otp_status,
        already_had_otp: true,
        user_has_credit: !!userCredit,
        message: userCredit ? "You already received credit for this OTP" : "OTP found previously"
      });
    }

    const template = String(row.sms_api_url || "").trim();
    if (!template) return res.status(400).json({ error: "NO_SMS_API_URL" });

    const phone = String(row.phone || "").trim();
    const encoded = encodeURIComponent(phone);

    let urlUsed = template;
    if (template.includes("{customernumber}")) {
      urlUsed = template.split("{customernumber}").join(encoded);
    } else {
      urlUsed = template + encoded;
    }

    const { statusCode, body } = await httpGet(urlUsed, 9000);

    // Try JSON first, fallback to text
    let parsed = null;
    try { parsed = JSON.parse(body); } catch {}

    let picked = null;
    
    if (parsed && parsed.data && Array.isArray(parsed.data) && parsed.data.length > 0) {
      const firstItem = parsed.data[0];
      if (firstItem.message) {
        const message = firstItem.message;
        
        // Look for pattern like "FB-10968"
        const prefixMatch = message.match(/(?:^|\s)[A-Za-z]{2,}-(\d{4,7})/);
        if (prefixMatch) {
          picked = prefixMatch[1];
        } else {
          const allCodes = message.match(/\b\d{4,7}\b/g) || [];
          if (allCodes.length > 0) {
            picked = allCodes[0];
          }
        }
      }
    }

    if (!picked) {
      return res.json({
        ok: true,
        phone,
        provider_status: statusCode,
        picked_code: null,
        has_otp: false,
        message: "No OTP found in response",
        credited: false
      });
    }

    // SIMPLE LOGIC: Check if OTP already exists and has credit
    const existingCredit = db.prepare(`
      SELECT 1 FROM otp_credits c
      JOIN otp_events e ON e.id = c.otp_event_id
      WHERE e.number_id = ? AND e.otp_code = ?
    `).get(row.number_id, picked);

    if (existingCredit) {
      // OTP already credited to someone
      db.prepare("UPDATE numbers SET otp_status=? WHERE id=?").run(picked, row.number_id);
      return res.json({
        ok: true,
        phone,
        provider_status: statusCode,
        picked_code: picked,
        has_otp: true,
        credited: false,
        duplicate_otp: true,
        message: "This OTP was already credited to another user"
      });
    }

    // Check if current user already has an OTP event for this
    const userEvent = db.prepare(`
      SELECT id FROM otp_events 
      WHERE number_id = ? AND otp_code = ? AND user_id = ?
    `).get(row.number_id, picked, req.user.id);

    let credited = false;
    let creditAmount = 0;

    if (userEvent) {
      // User already has OTP event but no credit - create credit
      try {
        const creditResult = db.prepare(`
          INSERT INTO otp_credits (user_id, otp_event_id, is_paid)
          VALUES (?, ?, 0)
        `).run(req.user.id, userEvent.id);
        
        if (creditResult.changes > 0) {
          credited = true;
          creditAmount = Number(row.price_egp || 0);
          updateUserBalance(req.user.id);
        }
      } catch (error) {
        console.log("Credit creation failed:", error.message);
      }
    } else {
      // Create new OTP event and credit
      try {
        db.transaction(() => {
          const otpEventResult = db.prepare(`
            INSERT INTO otp_events 
            (user_id, number_id, service_id, country_id, range_id, otp_code, price_egp)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(
            req.user.id,
            row.number_id,
            row.service_id,
            row.country_id,
            row.range_id,
            picked,
            Number(row.price_egp || 0)
          );

          const otpEventId = otpEventResult.lastInsertRowid;

          const creditResult = db.prepare(`
            INSERT INTO otp_credits (user_id, otp_event_id, is_paid)
            VALUES (?, ?, 0)
          `).run(req.user.id, otpEventId);
          
          if (creditResult.changes > 0) {
            credited = true;
            creditAmount = Number(row.price_egp || 0);
            updateUserBalance(req.user.id);
          }
        })();
      } catch (error) {
        console.log("Transaction failed:", error.message);
      }
    }

    // Update number status
    db.prepare("UPDATE numbers SET otp_status=? WHERE id=?").run(picked, row.number_id);

    // Track OTP
    try {
      db.prepare(`
        INSERT OR IGNORE INTO number_otp_tracker (number_id, otp_code, received_count)
        VALUES (?, ?, 1)
      `).run(row.number_id, picked);
    } catch (error) {
      // Ignore
    }

    res.json({
      ok: true,
      phone,
      provider_status: statusCode,
      picked_code: picked,
      has_otp: true,
      credited: credited,
      credit_amount: creditAmount,
      price_egp: Number(row.price_egp || 0),
      duplicate_otp: false,
      message: credited ? 
        `OTP credited! +${creditAmount} EGP added to your balance` : 
        "OTP found but could not be credited"
    });
  } catch (e) {
    console.error("Provider error:", e);
    res.status(502).json({ error: "PROVIDER_FAILED" });
  }
});

// Allocate a new number for service+country+range.
app.post("/numbers/allocate", auth, csrfProtect, (req, res) => {
  const { service_id, country_id, range_id } = req.body || {};
  const serviceId = Number(service_id || 0);
  const countryId = Number(country_id || 0);
  const rangeId = Number(range_id || 0);

  if (!serviceId || !countryId || !rangeId)
    return res.status(400).json({ error: "missing" });

  // Validate that range belongs to that country and is active
  const rangeRow = db
    .prepare(
      `
      SELECT r.id, r.price_egp, r.is_active, c.id as country_id, c.service_id
      FROM ranges r
      JOIN countries c ON c.id = r.country_id
      WHERE r.id=?
    `
    )
    .get(rangeId);

  if (!rangeRow) return res.status(404).json({ error: "NO_RANGE" });
  if (!rangeRow.is_active) return res.status(403).json({ error: "RANGE_DISABLED" });
  if (Number(rangeRow.country_id) !== countryId) return res.status(400).json({ error: "RANGE_COUNTRY_MISMATCH" });
  if (Number(rangeRow.service_id) !== serviceId) return res.status(400).json({ error: "RANGE_SERVICE_MISMATCH" });

  const now = Date.now();

  const allocateTx = db.transaction((userId) => {
    // get last number (to avoid repeat)
    const last = db
      .prepare("SELECT last_number_id FROM user_last_number WHERE user_id=?")
      .get(userId);
    const lastId = last ? Number(last.last_number_id || 0) : 0;

    // Clear any previous assignment for this user (keep system clean)
    db.prepare(
      `
      UPDATE numbers
      SET assigned_to_user_id=NULL,
          assigned_at=NULL,
          otp_status='pending'
      WHERE assigned_to_user_id=?
    `
    ).run(userId);

    // Try random free number excluding lastId
    let num = db
      .prepare(
        `
        SELECT id, phone
        FROM numbers
        WHERE service_id=? AND country_id=? AND range_id=? AND is_active=1
              AND assigned_to_user_id IS NULL
              AND (?=0 OR id != ?)
        ORDER BY RANDOM()
        LIMIT 1
      `
      )
      .get(serviceId, countryId, rangeId, lastId, lastId);

    // Fallback: allow same
    if (!num) {
      num = db
        .prepare(
          `
          SELECT id, phone
          FROM numbers
          WHERE service_id=? AND country_id=? AND range_id=? AND is_active=1
                AND assigned_to_user_id IS NULL
          ORDER BY RANDOM()
          LIMIT 1
        `
        )
        .get(serviceId, countryId, rangeId);
    }

    if (!num) return null;

    db.prepare(
      `
      UPDATE numbers
      SET assigned_to_user_id=?,
          assigned_at=?,
          otp_status='pending'
      WHERE id=?
    `
    ).run(userId, now, num.id);

    // remember last number
    db.prepare(
      `
      INSERT INTO user_last_number (user_id, last_number_id, updated_at)
      VALUES (?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET last_number_id=excluded.last_number_id, updated_at=excluded.updated_at
    `
    ).run(userId, num.id, now);

    return num.id;
  });

  const newId = allocateTx(req.user.id);
  if (!newId) return res.status(404).json({ error: "NO_NUMBERS" });

  const row = db
    .prepare(
      `
      SELECT
        n.id,
        n.phone,
        s.name AS service_name,
        c.name AS country_name,
        c.iso2 AS country_code,
        r.code AS range_code,
        r.price_egp AS price_egp
      FROM numbers n
      JOIN services s ON s.id=n.service_id
      JOIN countries c ON c.id=n.country_id
      JOIN ranges r ON r.id=n.range_id
      WHERE n.id=?
    `
    )
    .get(newId);

  res.json({
    ok: true,
    number: {
      id: row.id,
      phone: row.phone,
      service_name: row.service_name,
      country_name: row.country_name,
      country_code: row.country_code,
      range_id: row.range_id,
      range_code: row.range_code,
      range_label: row.range_code,
      price_egp: Number(row.price_egp || 0),
      otp_status: "pending",
      active_for_minutes: null,
    },
  });
});

// =====================
// ADMIN ROUTES
// =====================

// List users
app.get("/admin/users/list", auth, requireAdmin, (req, res) => {
  const users = db
    .prepare(
      `
      SELECT
        u.id,
        u.username,
        u.role,
        u.is_disabled,
        u.balance_egp,
        u.last_seen_at,
        u.chat_muted,
        CASE WHEN s.id IS NULL THEN 0 ELSE 1 END AS is_logged_in
      FROM users u
      LEFT JOIN sessions s ON s.user_id = u.id
      ORDER BY u.role DESC, u.username ASC
    `
    )
    .all();
  const now = Date.now();
  const online_window_ms = 45 * 1000;
  const out = (users || []).map(u => ({
    ...u,
    is_logged_in: Boolean(u.is_logged_in),
    is_online: u.last_seen_at ? (now - Number(u.last_seen_at) <= online_window_ms) : false
  }));
  res.json({ ok: true, users: out });
});

// Get user's detailed OTP list (admin view)
app.get("/admin/user-otp-list", auth, requireAdmin, (req, res) => {
  const { username } = req.query || {};
  if (!username) return res.status(400).json({ error: "missing" });

  const user = db.prepare("SELECT id FROM users WHERE username=?").get(username);
  if (!user) return res.status(404).json({ error: "NO_USER" });

  try {
    const rows = db.prepare(`
      SELECT 
        e.id,
        e.otp_code,
        e.price_egp,
        e.created_at,
        n.phone,
        s.name as service_name,
        ct.name as country_name,
        r.code as range_code,
        c.is_paid,
        c.credited_at,
        c.paid_at
      FROM otp_events e
      JOIN otp_credits c ON c.otp_event_id = e.id
      LEFT JOIN numbers n ON n.id = e.number_id
      LEFT JOIN services s ON s.id = e.service_id
      LEFT JOIN countries ct ON ct.id = e.country_id
      LEFT JOIN ranges r ON r.id = e.range_id
      WHERE c.user_id = ?
      ORDER BY e.created_at DESC
      LIMIT 200
    `).all(user.id);

    // Get total earnings (unpaid)
    const totalRow = db.prepare(`
      SELECT COALESCE(SUM(e.price_egp), 0) as total
      FROM otp_events e
      JOIN otp_credits c ON c.otp_event_id = e.id
      WHERE c.user_id = ? AND c.is_paid = 0
    `).get(user.id);

    const totalEarnings = Number(totalRow.total || 0);

    res.json({
      ok: true,
      username: username,
      otps: rows.map(row => ({
        ...row,
        price_egp: Number(row.price_egp || 0),
        date_formatted: new Date(Number(row.created_at || 0)).toLocaleString(),
        paid_at_formatted: row.paid_at ? new Date(Number(row.paid_at || 0)).toLocaleString() : null
      })),
      total_earnings: totalEarnings,
      otp_count: rows.length
    });
  } catch (error) {
    console.error("Error fetching admin OTP list:", error);
    res.status(500).json({ error: "SERVER_ERROR" });
  }
});

// Clear user's OTP list (mark all credits as paid)
app.post("/admin/clear-user-otps", auth, requireAdmin, csrfProtect, (req, res) => {
  const { username } = req.body || {};
  if (!username) return res.status(400).json({ error: "missing" });

  const user = db.prepare("SELECT id FROM users WHERE username=?").get(username);
  if (!user) return res.status(404).json({ error: "NO_USER" });

  try {
    db.transaction(() => {
      // Get all unpaid credits for this user
      const unpaidCredits = db.prepare(`
        SELECT c.id, e.price_egp 
        FROM otp_credits c
        JOIN otp_events e ON e.id = c.otp_event_id
        WHERE c.user_id = ? AND c.is_paid = 0
      `).all(user.id);

      const totalAmount = unpaidCredits.reduce((sum, credit) => sum + Number(credit.price_egp || 0), 0);
      const count = unpaidCredits.length;

      // Mark all unpaid credits as paid
      db.prepare(`
        UPDATE otp_credits 
        SET is_paid = 1, paid_at = ? 
        WHERE user_id = ? AND is_paid = 0
      `).run(Date.now(), user.id);

      // Update user balance to 0 (since all credits are now paid)
      db.prepare("UPDATE users SET balance_egp = 0 WHERE id = ?").run(user.id);

      // Log the clearance
      console.log(`Admin cleared OTP list for ${username}: ${count} credits, total ${totalAmount} EGP`);

      res.json({
        ok: true,
        message: `Cleared ${count} OTP credits totaling ${totalAmount} EGP`,
        cleared_count: count,
        cleared_amount: totalAmount,
        new_balance: 0
      });
    })();
  } catch (error) {
    console.error("Error clearing OTP list:", error);
    res.status(500).json({ error: "SERVER_ERROR" });
  }
});

// Delete single OTP record
app.post("/admin/delete-single-otp", auth, requireAdmin, csrfProtect, (req, res) => {
  const { otp_id } = req.body || {};
  const otpId = Number(otp_id || 0);
  if (!otpId) return res.status(400).json({ error: "missing" });

  try {
    db.transaction(() => {
      // Get the OTP event and credit info
      const otpInfo = db.prepare(`
        SELECT e.id, e.price_egp, e.user_id, c.id as credit_id
        FROM otp_events e
        JOIN otp_credits c ON c.otp_event_id = e.id
        WHERE e.id = ?
      `).get(otpId);

      if (!otpInfo) return res.status(404).json({ error: "NO_OTP" });

      // Delete the credit record first
      db.prepare("DELETE FROM otp_credits WHERE id = ?").run(otpInfo.credit_id);
      
      // Delete the OTP event
      db.prepare("DELETE FROM otp_events WHERE id = ?").run(otpId);
      
      // Update user balance
      updateUserBalance(otpInfo.user_id);

      res.json({
        ok: true,
        message: `OTP record deleted`,
        deleted_amount: Number(otpInfo.price_egp || 0)
      });
    })();
  } catch (error) {
    console.error("Error deleting single OTP:", error);
    res.status(500).json({ error: "SERVER_ERROR" });
  }
});

// Disable / enable user (same endpoint)
app.post(
  "/admin/users/disable",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { username, disabled } = req.body || {};
    if (!username) return res.status(400).json({ error: "missing" });

    const r = db.prepare("UPDATE users SET is_disabled=? WHERE username=?").run(
      disabled ? 1 : 0,
      username
    );
    if (!r.changes) return res.status(404).json({ error: "NO_USER" });

    res.json({ ok: true });
  }
);

// Kick user (delete their sessions only)
app.post(
  "/admin/users/kick",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { username } = req.body || {};
    if (!username) return res.status(400).json({ error: "missing" });

    const user = db.prepare("SELECT id FROM users WHERE username=?").get(username);
    if (!user) return res.status(404).json({ error: "NO_USER" });

    db.prepare("DELETE FROM sessions WHERE user_id=?").run(user.id);
    res.json({ ok: true });
  }
);

// Overview of services + countries + ranges + availability
app.get(
  "/admin/services/overview",
  auth,
  requireAdmin,
  (req, res) => {
    const services = db
      .prepare(
        `
        SELECT s.id, s.name, s.is_active, s.sort_order,
               COALESCE(SUM(
                 CASE
                   WHEN n.is_active=1 AND n.assigned_to_user_id IS NULL
                        AND c.is_active=1 AND r.is_active=1
                   THEN 1 ELSE 0
                 END
               ),0) AS available
        FROM services s
        LEFT JOIN countries c ON c.service_id=s.id
        LEFT JOIN ranges   r ON r.country_id=c.id
        LEFT JOIN numbers  n ON n.range_id=r.id
        GROUP BY s.id
        ORDER BY s.sort_order, s.name
      `
      )
      .all();

    const countries = db
      .prepare(
        `
        SELECT
          c.id,
          c.service_id,
          c.name,
          c.iso2,
          c.is_active,
          COALESCE(SUM(
            CASE
              WHEN n.is_active=1 AND n.assigned_to_user_id IS NULL
                   AND r.is_active=1
              THEN 1 ELSE 0
            END
          ),0) AS available
        FROM countries c
        LEFT JOIN ranges  r ON r.country_id=c.id
        LEFT JOIN numbers n ON n.range_id=r.id
        GROUP BY c.id
        ORDER BY c.service_id, c.name
      `
      )
      .all();

    const ranges = db
      .prepare(
        `
        SELECT
          r.id,
          r.country_id,
          r.code,
          r.api_key,
          r.sms_api_url,
          r.price_egp,
          r.is_active,
          COALESCE(SUM(
            CASE
              WHEN n.is_active=1 AND n.assigned_to_user_id IS NULL
              THEN 1 ELSE 0
            END
          ),0) AS available
        FROM ranges r
        LEFT JOIN numbers n ON n.range_id=r.id
        GROUP BY r.id
        ORDER BY r.country_id, r.code
      `
      )
      .all();

    res.json({ ok: true, services, countries, ranges });
  }
);

// -------- SERVICES CRUD --------
app.post(
  "/admin/services/create",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { name, sort_order } = req.body || {};
    const n = String(name || "").trim();
    const so = Number(sort_order || 0);
    if (!n) return res.status(400).json({ error: "missing" });

    try {
      const info = db
        .prepare("INSERT INTO services (name, sort_order, is_active) VALUES (?,?,1)")
        .run(n, so);

      res.json({ ok: true, service_id: info.lastInsertRowid });
    } catch (e) {
      if (String(e.message || "").includes("UNIQUE"))
        return res.status(409).json({ error: "SERVICE_EXISTS" });
      res.status(500).json({ error: "SERVER_ERROR" });
    }
  }
);

app.post(
  "/admin/services/set-active",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { service_id, is_active } = req.body || {};
    const sid = Number(service_id || 0);
    const active = Number(is_active) ? 1 : 0;
    if (!sid) return res.status(400).json({ error: "missing" });

    const r = db.prepare("UPDATE services SET is_active=? WHERE id=?").run(active, sid);
    if (!r.changes) return res.status(404).json({ error: "NO_SERVICE" });

    res.json({ ok: true });
  }
);

app.post(
  "/admin/services/delete",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { service_id } = req.body || {};
    const sid = Number(service_id || 0);
    if (!sid) return res.status(400).json({ error: "missing" });

    const r = db.prepare("DELETE FROM services WHERE id=?").run(sid);
    if (!r.changes) return res.status(404).json({ error: "NO_SERVICE" });

    res.json({ ok: true });
  }
);

// -------- COUNTRIES CRUD --------
app.post(
  "/admin/countries/create",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { service_id, name, iso2 } = req.body || {};
    const sid = Number(service_id || 0);
    const n = String(name || "").trim();
    const code = String(iso2 || "").trim().toUpperCase();
    if (!sid || !n || !code) return res.status(400).json({ error: "missing" });

    const svc = db.prepare("SELECT id FROM services WHERE id=?").get(sid);
    if (!svc) return res.status(404).json({ error: "NO_SERVICE" });

    try {
      const info = db
        .prepare("INSERT INTO countries (service_id, name, iso2, is_active) VALUES (?,?,?,1)")
        .run(sid, n, code);

      res.json({ ok: true, country_id: info.lastInsertRowid });
    } catch (e) {
      if (String(e.message || "").includes("UNIQUE"))
        return res.status(409).json({ error: "COUNTRY_EXISTS_FOR_SERVICE" });
      res.status(500).json({ error: "SERVER_ERROR" });
    }
  }
);

app.post(
  "/admin/countries/set-active",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { country_id, is_active } = req.body || {};
    const cid = Number(country_id || 0);
    const active = Number(is_active) ? 1 : 0;
    if (!cid) return res.status(400).json({ error: "missing" });

    const r = db.prepare("UPDATE countries SET is_active=? WHERE id=?").run(active, cid);
    if (!r.changes) return res.status(404).json({ error: "NO_COUNTRY" });

    res.json({ ok: true });
  }
);

app.post(
  "/admin/countries/delete",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { country_id } = req.body || {};
    const cid = Number(country_id || 0);
    if (!cid) return res.status(400).json({ error: "missing" });

    const r = db.prepare("DELETE FROM countries WHERE id=?").run(cid);
    if (!r.changes) return res.status(404).json({ error: "NO_COUNTRY" });

    res.json({ ok: true });
  }
);

// -------- RANGES CRUD --------
app.post(
  "/admin/ranges/create",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { country_id, code, price_egp } = req.body || {};
    const cid = Number(country_id || 0);
    const c = String(code || "").trim().toUpperCase();
    const price = Number(price_egp || 0);

    if (!cid || !c) return res.status(400).json({ error: "missing" });

    const country = db.prepare("SELECT id FROM countries WHERE id=?").get(cid);
    if (!country) return res.status(404).json({ error: "NO_COUNTRY" });

    try {
      const info = db
        .prepare("INSERT INTO ranges (country_id, code, price_egp, is_active) VALUES (?,?,?,1)")
        .run(cid, c, price);

      res.json({ ok: true, range_id: info.lastInsertRowid });
    } catch (e) {
      if (String(e.message || "").includes("UNIQUE"))
        return res.status(409).json({ error: "RANGE_EXISTS_FOR_COUNTRY" });
      res.status(500).json({ error: "SERVER_ERROR" });
    }
  }
);

app.post(
  "/admin/ranges/set-active",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { range_id, is_active } = req.body || {};
    const rid = Number(range_id || 0);
    const active = Number(is_active) ? 1 : 0;
    if (!rid) return res.status(400).json({ error: "missing" });

    const r = db.prepare("UPDATE ranges SET is_active=? WHERE id=?").run(active, rid);
    if (!r.changes) return res.status(404).json({ error: "NO_RANGE" });

    res.json({ ok: true });
  }
);

app.post(
  "/admin/ranges/set-price",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { range_id, price_egp } = req.body || {};
    const rid = Number(range_id || 0);
    const price = Number(price_egp || 0);
    if (!rid) return res.status(400).json({ error: "missing" });

    const r = db.prepare("UPDATE ranges SET price_egp=? WHERE id=?").run(price, rid);
    if (!r.changes) return res.status(404).json({ error: "NO_RANGE" });

    res.json({ ok: true });
  }
);

app.post(
  "/admin/ranges/set-api-key",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { range_id, api_key } = req.body || {};
    const rid = Number(range_id || 0);
    const key = String(api_key || "").trim();
    if (!rid) return res.status(400).json({ error: "missing" });

    const r = db.prepare("UPDATE ranges SET api_key=? WHERE id=?").run(key || null, rid);
    if (!r.changes) return res.status(404).json({ error: "NO_RANGE" });

    res.json({ ok: true });
  }
);

app.post(
  "/admin/ranges/set-sms-api-url",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { range_id, sms_api_url } = req.body || {};
    const rid = Number(range_id || 0);
    if (!rid) return res.status(400).json({ error: "missing" });

    const url = String(sms_api_url || "").trim();
    if (url && !(url.startsWith("http://") || url.startsWith("https://")))
      return res.status(400).json({ error: "BAD_URL" });

    const r = db.prepare("UPDATE ranges SET sms_api_url=? WHERE id=?").run(url || null, rid);
    if (!r.changes) return res.status(404).json({ error: "NO_RANGE" });

    res.json({ ok: true });
  }
);

app.post(
  "/admin/ranges/delete",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { range_id } = req.body || {};
    const rid = Number(range_id || 0);
    if (!rid) return res.status(400).json({ error: "missing" });

    const r = db.prepare("DELETE FROM ranges WHERE id=?").run(rid);
    if (!r.changes) return res.status(404).json({ error: "NO_RANGE" });

    res.json({ ok: true });
  }
);

// -------- NUMBERS --------
app.post(
  "/admin/numbers/upload",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { service_id, country_id, range_id, numbers } = req.body || {};
    const serviceId = Number(service_id || 0);
    const countryId = Number(country_id || 0);
    const rangeId = Number(range_id || 0);

    if (!serviceId || !countryId || !rangeId || !numbers)
      return res.status(400).json({ error: "missing" });

    // Validate scope
    const scope = db
      .prepare(
        `
        SELECT r.id, c.id as country_id, c.service_id
        FROM ranges r
        JOIN countries c ON c.id=r.country_id
        WHERE r.id=?
      `
      )
      .get(rangeId);

    if (!scope) return res.status(404).json({ error: "NO_RANGE" });
    if (Number(scope.country_id) !== countryId) return res.status(400).json({ error: "RANGE_COUNTRY_MISMATCH" });
    if (Number(scope.service_id) !== serviceId) return res.status(400).json({ error: "RANGE_SERVICE_MISMATCH" });

    const lines = Array.isArray(numbers) ? numbers : String(numbers)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (!lines.length)
      return res.status(400).json({ error: "NO_LINES" });

    const insert = db.prepare(
      `
      INSERT OR IGNORE INTO numbers
        (service_id, country_id, range_id, phone, otp_status)
      VALUES (?,?,?,?, 'pending')
    `
    );

    const tx = db.transaction(() => {
      let inserted = 0;
      for (const line of lines) {
        const r = insert.run(serviceId, countryId, rangeId, line);
        inserted += r.changes;
      }
      return inserted;
    });

    const inserted = tx();
    const ignored = Math.max(0, lines.length - inserted);

    res.json({ ok: true, inserted, skipped: ignored });
  }
);

app.post(
  "/admin/numbers/delete",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { phone } = req.body || {};
    const phoneStr = String(phone || "").trim();
    if (!phoneStr) return res.status(400).json({ error: "missing" });

    const r = db.prepare("DELETE FROM numbers WHERE phone=?").run(phoneStr);
    if (!r.changes) return res.status(404).json({ error: "NO_NUMBER" });
    
    res.json({ ok: true });
  }
);

app.post(
  "/admin/numbers/delete-all",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { service_id, country_id } = req.body || {};
    const serviceId = Number(service_id || 0);
    const countryId = Number(country_id || 0);

    if (!serviceId || !countryId) return res.status(400).json({ error: "missing" });

    const r = db
      .prepare("DELETE FROM numbers WHERE service_id=? AND country_id=?")
      .run(serviceId, countryId);

    res.json({ ok: true, deleted: r.changes });
  }
);

// =====================
// PUBLIC CHAT
// =====================
function getChatEnabled() {
  const row = db.prepare("SELECT is_enabled FROM chat_settings WHERE id=1").get();
  return row ? Number(row.is_enabled || 0) === 1 : true;
}

function colorForUserId(userId) {
  const n = Number(userId || 0);
  const h = (n * 137) % 360;
  const s = 70;
  const l = 55;

  const c = (1 - Math.abs(2 * l / 100 - 1)) * s / 100;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l / 100 - c / 2;
  let r1=0,g1=0,b1=0;
  if (h < 60) [r1,g1,b1] = [c,x,0];
  else if (h < 120) [r1,g1,b1] = [x,c,0];
  else if (h < 180) [r1,g1,b1] = [0,c,x];
  else if (h < 240) [r1,g1,b1] = [0,x,c];
  else if (h < 300) [r1,g1,b1] = [x,0,c];
  else [r1,g1,b1] = [c,0,x];

  const toHex = (v) => {
    const n = Math.round((v + m) * 255);
    return n.toString(16).padStart(2, "0");
  };
  return `#${toHex(r1)}${toHex(g1)}${toHex(b1)}`;
}

// Chat state (enabled/muted)
app.get("/chat/state", auth, (req, res) => {
  const enabled = getChatEnabled();
  const mutedRow = db.prepare("SELECT chat_muted FROM users WHERE id=?").get(req.user.id);
  const muted = mutedRow ? Number(mutedRow.chat_muted || 0) === 1 : false;
  res.json({ ok: true, enabled, muted, role: req.user.role });
});

// Fetch messages (polling)
app.get("/chat/messages", auth, (req, res) => {
  const afterId = Number(req.query.after_id || 0);
  const limit = Math.min(Number(req.query.limit || 50), 200);

  const rows = db
    .prepare(
      `
      SELECT
        m.id,
        m.user_id,
        m.type,
        m.content,
        m.created_at,
        u.username,
        u.role
      FROM chat_messages m
      LEFT JOIN users u ON u.id = m.user_id
      WHERE m.id > ?
      ORDER BY m.id ASC
      LIMIT ?
    `
    )
    .all(afterId, limit);

  const isAdmin = req.user.role === "admin";

  const messages = rows.map((r) => {
    const fromRole = r.role || "customer";
    const isFromAdmin = fromRole === "admin";

    const displayName = isFromAdmin
      ? "ADMIN"
      : (isAdmin ? (r.username || "unknown") : "Someone");

    const color = isFromAdmin ? "#ff2d2d" : colorForUserId(r.user_id);

    return {
      id: r.id,
      type: r.type,
      content: r.content,
      created_at: r.created_at,
      display_name: displayName,
      color,
      from_user_id: isAdmin ? r.user_id : null,
      from_username: isAdmin ? (r.username || null) : null,
      from_role: isAdmin ? fromRole : null,
      is_admin: isFromAdmin,
    };
  });

  res.json({ ok: true, enabled: getChatEnabled(), messages });
});

// Send message (text/image)
app.post("/chat/send", auth, csrfProtect, (req, res) => {
  const enabled = getChatEnabled();
  const isAdmin = req.user.role === "admin";

  if (!enabled && !isAdmin) return res.status(403).json({ error: "CHAT_DISABLED" });

  const userRow = db.prepare("SELECT chat_muted FROM users WHERE id=?").get(req.user.id);
  const muted = userRow ? Number(userRow.chat_muted || 0) === 1 : false;
  if (muted && !isAdmin) return res.status(403).json({ error: "MUTED" });

  const { type, text, image_data_url } = req.body || {};
  const t = String(type || "text");

  let content = "";
  if (t === "image") {
    content = String(image_data_url || "");
    if (!content.startsWith("data:image/")) return res.status(400).json({ error: "BAD_IMAGE" });
    if (content.length > 1200000) return res.status(413).json({ error: "IMAGE_TOO_LARGE" });
  } else {
    content = String(text || "").trim();
    if (!content) return res.status(400).json({ error: "EMPTY" });
    if (content.length > 800) return res.status(413).json({ error: "TOO_LONG" });
  }

  const info = db
    .prepare("INSERT INTO chat_messages (user_id, type, content) VALUES (?,?,?)")
    .run(req.user.id, t, content);

  res.json({ ok: true, message_id: info.lastInsertRowid });
});

// Admin: toggle chat enabled
app.post(
  "/admin/chat/toggle",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { enabled } = req.body || {};
    const en = enabled ? 1 : 0;
    db.prepare("UPDATE chat_settings SET is_enabled=?, updated_at=? WHERE id=1").run(en, Date.now());
    res.json({ ok: true, enabled: Boolean(en) });
  }
);

// Admin: delete one message
app.post(
  "/admin/chat/delete",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { message_id } = req.body || {};
    const mid = Number(message_id || 0);
    if (!mid) return res.status(400).json({ error: "missing" });

    const r = db.prepare("DELETE FROM chat_messages WHERE id=?").run(mid);
    if (!r.changes) return res.status(404).json({ error: "NO_MESSAGE" });
    res.json({ ok: true });
  }
);

// Admin: clear chat
app.post(
  "/admin/chat/clear",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    db.prepare("DELETE FROM chat_messages").run();
    res.json({ ok: true });
  }
);

// Admin: mute/unmute a user in chat
app.post(
  "/admin/chat/mute-user",
  auth,
  requireAdmin,
  csrfProtect,
  (req, res) => {
    const { username, muted } = req.body || {};
    const u = String(username || "").trim();
    if (!u) return res.status(400).json({ error: "missing" });
    const m = muted ? 1 : 0;

    const r = db.prepare("UPDATE users SET chat_muted=? WHERE username=?").run(m, u);
    if (!r.changes) return res.status(404).json({ error: "NO_USER" });
    res.json({ ok: true, muted: Boolean(m) });
  }
);

// =====================
// SAVER (store lines per user)
// =====================
app.get("/saver/stats", auth, (req, res) => {
  const row = db.prepare("SELECT COUNT(*) AS c FROM saver_items WHERE user_id=?").get(req.user.id);
  res.json({ ok: true, total_lines: Number(row.c || 0) });
});

app.post("/saver/save", auth, csrfProtect, (req, res) => {
  const { lines_text } = req.body || {};
  const raw = String(lines_text || "");
  const lines = raw
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  if (!lines.length) return res.status(400).json({ error: "EMPTY" });
  if (lines.length > 5000) return res.status(413).json({ error: "TOO_MANY_LINES" });

  const insert = db.prepare("INSERT INTO saver_items (user_id, line) VALUES (?,?)");
  const tx = db.transaction(() => {
    for (const line of lines) {
      const parts = line.split(":");
      if (parts.length < 3) continue;
      insert.run(req.user.id, line);
    }
  });
  tx();

  const row = db.prepare("SELECT COUNT(*) AS c FROM saver_items WHERE user_id=?").get(req.user.id);
  res.json({ ok: true, total_lines: Number(row.c || 0) });
});

app.get("/saver/download", auth, (req, res) => {
  const rows = db
    .prepare("SELECT line FROM saver_items WHERE user_id=? ORDER BY id ASC")
    .all(req.user.id);

  const text = rows.map(r => r.line).join("\n");
  const filename = `${req.user.username}.txt`;

  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(text);
});

app.post("/saver/clear", auth, csrfProtect, (req, res) => {
  db.prepare("DELETE FROM saver_items WHERE user_id=?").run(req.user.id);
  res.json({ ok: true });
});

// =====================
// ACCOUNT PASSWORD CHANGE (Settings Panel)
// =====================
app.post("/account/settings/change-password", auth, csrfProtect, pwChangeLimiter, async (req, res) => {
  const { currentPw, newPw } = req.body || {};
  if (!currentPw || !newPw) return res.status(400).json({ error: "missing" });

  if (String(newPw).length < 8) return res.status(400).json({ error: "WEAK_PASSWORD" });

  const user = db.prepare("SELECT id, password_hash FROM users WHERE id=?").get(req.user.id);
  if (!user) return res.status(401).json({ error: "NOT_AUTH" });

  const ok = await bcrypt.compare(currentPw, user.password_hash);
  if (!ok) return res.status(401).json({ error: "WRONG_CURRENT_PASSWORD" });

  const new_hash = await bcrypt.hash(newPw, 12);
  db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(new_hash, req.user.id);

  // Force logout everywhere
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(req.user.id);

  res.json({ ok: true });
});

// =====================
// OTP CLEANUP ROUTE
// =====================

// Admin route to trigger OTP cleanup
app.post("/admin/cleanup-otp-events", auth, requireAdmin, csrfProtect, (req, res) => {
  const cleaned = cleanupOrphanedOtpEvents();
  res.json({ ok: true, cleaned_count: cleaned });
});

// Run cleanup on startup (after 5 seconds)
setTimeout(() => {
  cleanupOrphanedOtpEvents();
}, 5000);

// =====================
// HEALTH CHECK & INFO
// =====================
app.get("/health", (req, res) => {
  res.json({ 
    ok: true, 
    status: "healthy",
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || "development"
  });
});

app.get("/info", (req, res) => {
  res.json({
    name: "D3S Portal API",
    version: "1.0.0",
    status: "running",
    environment: process.env.NODE_ENV || "development"
  });
});

// =====================
// ERROR HANDLER
// =====================
app.use((err, req, res, next) => {
  console.error("SERVER_ERROR:", err);
  res.status(500).json({ error: "SERVER_ERROR" });
});

// =====================
// SERVER START
// =====================
const server = app.listen(PORT, () => {
  console.log(`🚀 Backend running on port ${PORT}`);
  console.log(`📡 Environment: ${process.env.NODE_ENV || "development"}`);
  console.log(`🌐 URL: http://localhost:${PORT}`);
});

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM signal received: closing HTTP server');
  server.close(() => {
    console.log('HTTP server closed');
    process.exit(0);
  });
});