// server/db.js
const Database = require("better-sqlite3");
const path = require("path");
const bcrypt = require("bcrypt");

// Use persistent storage location for production
const isProduction = process.env.NODE_ENV === "production";
const dbPath = isProduction 
  ? path.join(__dirname, "data", "database.db")  // Persistent storage
  : path.join(__dirname, "data.db");

// Ensure data directory exists in production
if (isProduction) {
  const fs = require("fs");
  const dataDir = path.join(__dirname, "data");
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
}

const db = new Database(dbPath, { 
  verbose: isProduction ? undefined : console.log 
});

// ---------- helpers for light migrations ----------
function hasColumn(table, col) {
  try {
    const rows = db.prepare(`PRAGMA table_info(${table})`).all();
    return rows.some(r => r.name === col);
  } catch {
    return false;
  }
}

function tryExec(sql) {
  try { db.exec(sql); } catch (e) { /* ignore */ }
}

// Wrap schema changes in a transaction
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

BEGIN;

/* USERS + AUTH TABLES */

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'customer',
  is_disabled INTEGER NOT NULL DEFAULT 0,
  balance_egp INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER NOT NULL DEFAULT 0,
  chat_muted INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  csrf_token TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')*1000),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS login_throttle (
  user_id INTEGER PRIMARY KEY,
  strikes INTEGER NOT NULL DEFAULT 0,
  window_started_at INTEGER NOT NULL DEFAULT 0,
  next_allowed_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

/* REMEMBER LAST NUMBER (to avoid immediate repeat) */
CREATE TABLE IF NOT EXISTS user_last_number (
  user_id INTEGER PRIMARY KEY,
  last_number_id INTEGER,
  updated_at INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

/* OTP SERVICES + COUNTRIES */

CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS countries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  iso2 TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(service_id, name),
  FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
);

/* RANGES INSIDE EACH COUNTRY */
CREATE TABLE IF NOT EXISTS ranges (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  country_id INTEGER NOT NULL,
  code TEXT NOT NULL,                -- e.g. MS, PS
  api_key TEXT,                      -- optional (legacy)
  sms_api_url TEXT,                  -- SMS report URL template per range
  price_egp INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  UNIQUE(country_id, code),
  FOREIGN KEY (country_id) REFERENCES countries(id) ON DELETE CASCADE
);

/* NUMBERS (belongs to service + country + range) */
CREATE TABLE IF NOT EXISTS numbers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  service_id INTEGER NOT NULL,
  country_id INTEGER NOT NULL,
  range_id INTEGER,
  phone TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  assigned_to_user_id INTEGER,
  assigned_at INTEGER,
  expires_at INTEGER,
  otp_status TEXT,

  UNIQUE(service_id, country_id, range_id, phone),

  FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE,
  FOREIGN KEY (country_id) REFERENCES countries(id) ON DELETE CASCADE,
  FOREIGN KEY (range_id) REFERENCES ranges(id) ON DELETE CASCADE,
  FOREIGN KEY (assigned_to_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_numbers_available
  ON numbers(service_id, country_id, range_id, is_active, assigned_to_user_id);

/* OTP EVENTS with uniqueness constraints */
CREATE TABLE IF NOT EXISTS otp_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  number_id INTEGER,
  service_id INTEGER,
  country_id INTEGER,
  range_id INTEGER,
  otp_code TEXT NOT NULL,
  price_egp INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')*1000),
  
  -- Unique constraint: Same OTP code for same number cannot be credited twice
  UNIQUE(number_id, otp_code),
  
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (number_id) REFERENCES numbers(id) ON DELETE SET NULL,
  FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE SET NULL,
  FOREIGN KEY (country_id) REFERENCES countries(id) ON DELETE SET NULL,
  FOREIGN KEY (range_id) REFERENCES ranges(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_otp_events_user ON otp_events(user_id);
CREATE INDEX IF NOT EXISTS idx_otp_events_number ON otp_events(number_id);

/* OTP CREDITS TRACKING */
CREATE TABLE IF NOT EXISTS otp_credits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  otp_event_id INTEGER NOT NULL,
  credited_at INTEGER NOT NULL DEFAULT (strftime('%s','now')*1000),
  is_paid INTEGER NOT NULL DEFAULT 0,  -- 0 = not paid, 1 = paid (admin cleared)
  paid_at INTEGER,
  
  UNIQUE(otp_event_id),  -- One OTP event can only be credited once
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (otp_event_id) REFERENCES otp_events(id) ON DELETE CASCADE
);

/* NUMBER_OTP_TRACKER (tracks which OTPs have been received from which numbers) */
CREATE TABLE IF NOT EXISTS number_otp_tracker (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number_id INTEGER NOT NULL,
  otp_code TEXT NOT NULL,
  first_received_at INTEGER NOT NULL DEFAULT (strftime('%s','now')*1000),
  received_count INTEGER NOT NULL DEFAULT 1,
  
  UNIQUE(number_id, otp_code),  -- Same OTP from same number can only be tracked once
  FOREIGN KEY (number_id) REFERENCES numbers(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_number_otp_tracker ON number_otp_tracker(number_id, otp_code);

/* PUBLIC CHAT */
CREATE TABLE IF NOT EXISTS chat_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  is_enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL DEFAULT (strftime('%s','now')*1000)
);

INSERT OR IGNORE INTO chat_settings (id, is_enabled) VALUES (1, 1);

CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  type TEXT NOT NULL,                -- 'text' | 'image'
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')*1000),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_created
  ON chat_messages(created_at);

/* SAVER (store lines per user) */
CREATE TABLE IF NOT EXISTS saver_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  line TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (strftime('%s','now')*1000),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_saver_items_user
  ON saver_items(user_id, id);

COMMIT;
`);

// --------------------
// LIGHT MIGRATIONS
// --------------------

// users.balance_egp
if (!hasColumn("users", "balance_egp")) {
  tryExec(`ALTER TABLE users ADD COLUMN balance_egp INTEGER NOT NULL DEFAULT 0;`);
}

// users.last_seen_at (online/offline indicator)
if (!hasColumn("users", "last_seen_at")) {
  tryExec(`ALTER TABLE users ADD COLUMN last_seen_at INTEGER NOT NULL DEFAULT 0;`);
}

// users.chat_muted (admin can mute public chat)
if (!hasColumn("users", "chat_muted")) {
  tryExec(`ALTER TABLE users ADD COLUMN chat_muted INTEGER NOT NULL DEFAULT 0;`);
}

// numbers.range_id
if (!hasColumn("numbers", "range_id")) {
  tryExec(`ALTER TABLE numbers ADD COLUMN range_id INTEGER;`);
  try {
    const countries = db.prepare("SELECT id FROM countries").all();
    for (const country of countries) {
      const ranges = db.prepare("SELECT id FROM ranges WHERE country_id = ? ORDER BY id LIMIT 1").all(country.id);
      if (ranges.length > 0) {
        const rangeId = ranges[0].id;
        db.prepare("UPDATE numbers SET range_id = ? WHERE country_id = ? AND range_id IS NULL").run(rangeId, country.id);
      }
    }
  } catch (e) {
    console.log("Migration: Could not update existing numbers with range_id");
  }
}

// ranges.sms_api_url
if (!hasColumn("ranges", "sms_api_url")) {
  tryExec(`ALTER TABLE ranges ADD COLUMN sms_api_url TEXT;`);
}

// Add index for otp_events if not exists
tryExec(`CREATE INDEX IF NOT EXISTS idx_otp_events_user ON otp_events(user_id)`);
tryExec(`CREATE INDEX IF NOT EXISTS idx_otp_events_number ON otp_events(number_id)`);
tryExec(`CREATE INDEX IF NOT EXISTS idx_number_otp_tracker ON number_otp_tracker(number_id, otp_code)`);

// --------------------
// SEED BASIC DATA IF EMPTY
// --------------------
const hasServices = db.prepare("SELECT COUNT(*) AS c FROM services").get().c > 0;

if (!hasServices) {
  const insertService = db.prepare(
    "INSERT INTO services (name, sort_order, is_active) VALUES (?,?,1)"
  );
  const insertCountry = db.prepare(
    "INSERT INTO countries (service_id, name, iso2, is_active) VALUES (?,?,?,1)"
  );
  const insertRange = db.prepare(
    "INSERT INTO ranges (country_id, code, price_egp, is_active) VALUES (?,?,?,1)"
  );
  const insertNumber = db.prepare(
    "INSERT INTO numbers (service_id, country_id, range_id, phone, otp_status) VALUES (?,?,?,?, 'pending')"
  );

  const tx = db.transaction(() => {
    // WhatsApp
    insertService.run("WhatsApp", 1);
    const whatsappId = db.prepare("SELECT id FROM services WHERE name='WhatsApp'").get().id;

    // Facebook
    insertService.run("Facebook", 2);
    const fbId = db.prepare("SELECT id FROM services WHERE name='Facebook'").get().id;

    // Example countries & placeholder numbers
    const sample = [
      { serviceId: whatsappId, name: "Senegal", iso2: "SN", phones: ["+221766000111", "+221766000222"] },
      { serviceId: whatsappId, name: "Bolivia", iso2: "BO", phones: ["+59170000011", "+59170000022"] },
      { serviceId: fbId,       name: "Senegal", iso2: "SN", phones: ["+221777000111"] },
      { serviceId: fbId,       name: "Bolivia", iso2: "BO", phones: ["+59171000011"] }
    ];

    for (const row of sample) {
      insertCountry.run(row.serviceId, row.name, row.iso2);

      const countryId = db
        .prepare("SELECT id FROM countries WHERE service_id=? AND name=?")
        .get(row.serviceId, row.name).id;

      // Seed two example ranges per country
      insertRange.run(countryId, "MS", 10);  // 10 EGP
      insertRange.run(countryId, "PS", 15);  // 15 EGP

      const msRangeId = db
        .prepare("SELECT id FROM ranges WHERE country_id=? AND code='MS'")
        .get(countryId).id;

      // Put all sample numbers into MS by default
      for (const ph of row.phones) {
        insertNumber.run(row.serviceId, countryId, msRangeId, ph);
      }
    }
  });

  tx();
}

// Create default admin user if doesn't exist (username: admin, password: admin123)
const adminExists = db.prepare("SELECT COUNT(*) AS c FROM users WHERE username='admin'").get().c > 0;
if (!adminExists) {
  const password_hash = bcrypt.hashSync("admin123", 12);
  db.prepare(
    "INSERT INTO users (username, password_hash, role) VALUES (?,?, 'admin')"
  ).run("admin", password_hash);
  console.log("Created default admin user: admin / admin123");
}

// Create a sample customer for testing if none exists
const customerExists = db.prepare("SELECT COUNT(*) AS c FROM users WHERE role='customer'").get().c > 0;
if (!customerExists) {
  const password_hash = bcrypt.hashSync("customer123", 12);
  db.prepare(
    "INSERT INTO users (username, password_hash, role, balance_egp) VALUES (?,?, 'customer', 0)"
  ).run("customer", password_hash);
  console.log("Created sample customer user: customer / customer123");
}

// Export database connection
module.exports = db;