const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const Database = require("better-sqlite3");

function loadEnvFile() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) {
    return;
  }

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const separatorIndex = line.indexOf("=");
    if (separatorIndex === -1) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    let value = line.slice(separatorIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadEnvFile();

const app = express();
const port = process.env.PORT || 3000;
const adminUsername = process.env.ADMIN_USERNAME || "admin";
const adminPassword = process.env.ADMIN_PASSWORD || "admin123";
const telegramBotToken = process.env.TELEGRAM_BOT_TOKEN || "";
let telegramChatId = process.env.TELEGRAM_CHAT_ID || "";

const dataDir = path.join(__dirname, "data");
const dbPath = path.join(dataDir, "app.db");

fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS visitors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visitor_token TEXT UNIQUE NOT NULL,
    source TEXT,
    referrer TEXT,
    raw_referrer TEXT,
    first_seen_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS visits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visitor_token TEXT NOT NULL,
    source TEXT,
    referrer TEXT,
    raw_referrer TEXT,
    visited_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS submissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visitor_token TEXT,
    name TEXT NOT NULL,
    surname TEXT NOT NULL,
    phone TEXT NOT NULL,
    description TEXT NOT NULL,
    source TEXT,
    referrer TEXT,
    raw_referrer TEXT,
    status TEXT,
    status_updated_at TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS board_columns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    column_key TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0,
    is_system INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
`);

function ensureColumn(tableName, columnName, definition) {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all();
  if (!columns.some((column) => column.name === columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
  }
}

ensureColumn("board_columns", "archived", "INTEGER NOT NULL DEFAULT 0");

ensureColumn("visitors", "referrer", "TEXT");
ensureColumn("visitors", "raw_referrer", "TEXT");
ensureColumn("visits", "referrer", "TEXT");
ensureColumn("visits", "raw_referrer", "TEXT");
ensureColumn("submissions", "referrer", "TEXT");
ensureColumn("submissions", "raw_referrer", "TEXT");
ensureColumn("submissions", "status", "TEXT");
ensureColumn("submissions", "status_updated_at", "TEXT");

const initialColumns = [
  { columnKey: "new", name: "New Leads", position: 1, isSystem: 1 },
  { columnKey: "talked", name: "Talked", position: 2, isSystem: 1 },
  { columnKey: "not_answered", name: "Not Answered", position: 3, isSystem: 1 },
  { columnKey: "completed", name: "Completed", position: 4, isSystem: 1 }
];

const insertBoardColumn = db.prepare(`
  INSERT OR IGNORE INTO board_columns (column_key, name, position, is_system, created_at)
  VALUES (@columnKey, @name, @position, @isSystem, @createdAt)
`);

for (const column of initialColumns) {
  insertBoardColumn.run({ ...column, createdAt: new Date().toISOString() });
}

db.exec("UPDATE submissions SET status = 'new' WHERE status IS NULL OR TRIM(status) = ''");
db.exec("UPDATE submissions SET status_updated_at = created_at WHERE status_updated_at IS NULL OR TRIM(status_updated_at) = ''");

const knownColumnKeys = new Set(
  db.prepare("SELECT column_key AS columnKey FROM board_columns").all().map((row) => row.columnKey)
);
const unknownStatuses = db
  .prepare("SELECT DISTINCT status FROM submissions WHERE status IS NOT NULL AND TRIM(status) != ''")
  .all()
  .map((row) => row.status)
  .filter((status) => !knownColumnKeys.has(status));

for (const status of unknownStatuses) {
  insertBoardColumn.run({
    columnKey: status,
    name: status.replace(/_/g, " ").replace(/\b\w/g, (character) => character.toUpperCase()),
    position: 100 + knownColumnKeys.size,
    isSystem: 0,
    createdAt: new Date().toISOString()
  });
  knownColumnKeys.add(status);
}

const upsertVisitor = db.prepare(`
  INSERT INTO visitors (visitor_token, source, referrer, raw_referrer, first_seen_at, last_seen_at)
  VALUES (@visitorToken, @source, @referrer, @rawReferrer, @timestamp, @timestamp)
  ON CONFLICT(visitor_token) DO UPDATE SET
    source = CASE
      WHEN visitors.source IS NULL OR visitors.source = 'direct' THEN excluded.source
      ELSE visitors.source
    END,
    referrer = COALESCE(visitors.referrer, excluded.referrer),
    raw_referrer = COALESCE(visitors.raw_referrer, excluded.raw_referrer),
    last_seen_at = excluded.last_seen_at
`);

const insertVisit = db.prepare(`
  INSERT INTO visits (visitor_token, source, referrer, raw_referrer, visited_at)
  VALUES (@visitorToken, @source, @referrer, @rawReferrer, @timestamp)
`);

const insertSubmission = db.prepare(`
  INSERT INTO submissions (
    visitor_token,
    name,
    surname,
    phone,
    description,
    source,
    referrer,
    raw_referrer,
    status,
    status_updated_at,
    created_at
  )
  VALUES (
    @visitorToken,
    @name,
    @surname,
    @phone,
    @description,
    @source,
    @referrer,
    @rawReferrer,
    @status,
    @statusUpdatedAt,
    @timestamp
  )
`);

const getVisitor = db.prepare(`
  SELECT visitor_token AS visitorToken, source, referrer, raw_referrer AS rawReferrer
  FROM visitors
  WHERE visitor_token = ?
`);

const updateSubmissionStatus = db.prepare(`
  UPDATE submissions
  SET status = @status, status_updated_at = @timestamp
  WHERE id = @id
`);
const deleteSubmission = db.prepare("DELETE FROM submissions WHERE id = ?");
const getBoardColumns = db.prepare(`
  SELECT
    id,
    column_key AS columnKey,
    name,
    position,
    archived,
    is_system AS isSystem
  FROM board_columns
  ORDER BY position ASC, id ASC
`);
const getBoardColumnByKey = db.prepare(`
  SELECT
    id,
    column_key AS columnKey,
    name,
    position,
    archived,
    is_system AS isSystem
  FROM board_columns
  WHERE column_key = ?
`);
const getMaxBoardColumnPosition = db.prepare("SELECT COALESCE(MAX(position), 0) AS maxPosition FROM board_columns");
const createBoardColumn = db.prepare(`
  INSERT INTO board_columns (column_key, name, position, is_system, created_at)
  VALUES (@columnKey, @name, @position, 0, @createdAt)
`);
const renameBoardColumn = db.prepare(`
  UPDATE board_columns
  SET name = @name
  WHERE column_key = @columnKey
`);
const updateBoardColumnArchiveState = db.prepare(`
  UPDATE board_columns
  SET archived = @archived
  WHERE column_key = @columnKey
`);
const deleteBoardColumn = db.prepare("DELETE FROM board_columns WHERE column_key = ?");
const deleteSubmissionsByStatus = db.prepare("DELETE FROM submissions WHERE status = ?");

app.use(express.json());
app.use("/static", express.static(path.join(__dirname, "public")));

function parseCookies(cookieHeader = "") {
  return cookieHeader
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean)
    .reduce((acc, part) => {
      const dividerIndex = part.indexOf("=");
      if (dividerIndex === -1) {
        return acc;
      }
      const key = part.slice(0, dividerIndex);
      const value = part.slice(dividerIndex + 1);
      acc[key] = decodeURIComponent(value);
      return acc;
    }, {});
}

function issueVisitorToken(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  let visitorToken = cookies.visitor_token;

  if (!visitorToken) {
    visitorToken = crypto.randomUUID();
    res.setHeader(
      "Set-Cookie",
      `visitor_token=${encodeURIComponent(visitorToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`
    );
  }

  return visitorToken;
}

function normalizeSource(value) {
  if (!value || typeof value !== "string") {
    return "";
  }

  const input = value.trim().toLowerCase();

  if (!input) {
    return "";
  }

  if (input.includes("instagram") || input.includes("ig")) {
    return "instagram";
  }

  if (input.includes("telegram") || input.includes("t.me")) {
    return "telegram";
  }

  if (input.includes("linkedin")) {
    return "linkedin";
  }

  if (input.includes("facebook") || input.includes("fb")) {
    return "facebook";
  }

  if (input.includes("whatsapp")) {
    return "whatsapp";
  }

  if (input.includes("google")) {
    return "google";
  }

  if (input.includes("youtube")) {
    return "youtube";
  }

  return input.replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
}

function detectKnownSource(value) {
  const normalized = normalizeSource(value);
  if (["instagram", "telegram", "linkedin", "facebook", "whatsapp", "google", "youtube"].includes(normalized)) {
    return normalized;
  }

  return "";
}

function normalizeColumnName(value) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
}

function slugifyColumnKey(value) {
  return normalizeColumnName(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function createUniqueColumnKey(name) {
  const base = slugifyColumnKey(name) || "column";
  let candidate = base;
  let index = 2;

  while (getBoardColumnByKey.get(candidate)) {
    candidate = `${base}_${index}`;
    index += 1;
  }

  return candidate;
}

function normalizeStatus(value) {
  const status = typeof value === "string" ? value.trim().toLowerCase() : "";
  return getBoardColumnByKey.get(status) ? status : "new";
}

function getReferrerHost(rawReferrer) {
  if (!rawReferrer) {
    return null;
  }

  try {
    return new URL(rawReferrer).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

function detectSourceFromHeaders(req) {
  const explicitSource = normalizeSource(req.query.source || req.query.utm_source || "");
  if (explicitSource) {
    return explicitSource;
  }

  const rawReferrer = req.get("referer") || "";
  const referrerSource = detectKnownSource(rawReferrer);
  if (referrerSource) {
    return referrerSource;
  }

  const userAgent = (req.get("user-agent") || "").toLowerCase();

  if (userAgent.includes("instagram")) {
    return "instagram";
  }

  if (userAgent.includes("telegram")) {
    return "telegram";
  }

  if (userAgent.includes("linkedinapp") || userAgent.includes("linkedin")) {
    return "linkedin";
  }

  if (userAgent.includes("fban") || userAgent.includes("fbav") || userAgent.includes("facebook")) {
    return "facebook";
  }

  return "direct";
}

function getSourceContext(req) {
  const rawReferrer = req.get("referer") || null;
  return {
    source: detectSourceFromHeaders(req),
    referrer: getReferrerHost(rawReferrer),
    rawReferrer
  };
}

function mergeSourceContext(currentContext, storedContext) {
  const storedSource = storedContext?.source || "direct";
  const currentSource = currentContext.source || "direct";

  return {
    source: currentSource !== "direct" ? currentSource : storedSource,
    referrer: currentContext.referrer || storedContext?.referrer || null,
    rawReferrer: currentContext.rawReferrer || storedContext?.rawReferrer || null
  };
}

function escapeTelegramText(value) {
  return String(value ?? "").replace(/[&<>]/g, (character) => {
    if (character === "&") {
      return "&amp;";
    }

    if (character === "<") {
      return "&lt;";
    }

    return "&gt;";
  });
}

function normalizePhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  if (!digits) {
    return "";
  }

  const normalized = digits.startsWith("998") ? digits.slice(0, 12) : `998${digits}`.slice(0, 12);
  const groups = [
    normalized.slice(0, 3),
    normalized.slice(3, 5),
    normalized.slice(5, 8),
    normalized.slice(8, 10),
    normalized.slice(10, 12)
  ].filter(Boolean);

  return `+${groups.join(" ")}`;
}

async function sendTelegramNotification(submission) {
  if (!telegramBotToken) {
    return;
  }

  if (!telegramChatId) {
    telegramChatId = await resolveTelegramChatId();
  }

  if (!telegramChatId) {
    throw new Error("Telegram chat ID is not configured. Send /start to the bot first or set TELEGRAM_CHAT_ID.");
  }

  const message = [
    "<b>New request</b>",
    `${escapeTelegramText(submission.name)} sent a request.`,
    "",
    `<b>Name:</b> ${escapeTelegramText(submission.name)} ${escapeTelegramText(submission.surname)}`,
    `<b>Phone:</b> ${escapeTelegramText(submission.phone)}`,
    `<b>Source:</b> ${escapeTelegramText(submission.source)}`,
    `<b>Referrer:</b> ${escapeTelegramText(submission.referrer || "-")}`,
    `<b>Description:</b> ${escapeTelegramText(submission.description)}`
  ].join("\n");

  const response = await fetch(`https://api.telegram.org/bot${telegramBotToken}/sendMessage`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      chat_id: telegramChatId,
      text: message,
      parse_mode: "HTML"
    })
  });

  if (!response.ok) {
    const details = await response.text();
    throw new Error(`Telegram notification failed: ${details}`);
  }
}

async function resolveTelegramChatId() {
  if (!telegramBotToken) {
    return "";
  }

  const response = await fetch(`https://api.telegram.org/bot${telegramBotToken}/getUpdates`);
  if (!response.ok) {
    return "";
  }

  const payload = await response.json();
  const updates = Array.isArray(payload.result) ? payload.result : [];

  for (let index = updates.length - 1; index >= 0; index -= 1) {
    const update = updates[index];
    const chatId =
      update?.message?.chat?.id ||
      update?.channel_post?.chat?.id ||
      update?.my_chat_member?.chat?.id ||
      update?.chat_join_request?.chat?.id;

    if (chatId) {
      return String(chatId);
    }
  }

  return "";
}

function trackVisit(req, res) {
  const visitorToken = issueVisitorToken(req, res);
  const storedContext = getVisitor.get(visitorToken);
  const sourceContext = mergeSourceContext(getSourceContext(req), storedContext);
  const timestamp = new Date().toISOString();

  upsertVisitor.run({ visitorToken, timestamp, ...sourceContext });
  insertVisit.run({ visitorToken, timestamp, ...sourceContext });

  return { visitorToken, ...sourceContext };
}

function sendHtml(res, fileName) {
  res.sendFile(path.join(__dirname, "public", fileName));
}

function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization || "";

  if (!authHeader.startsWith("Basic ")) {
    res.setHeader("WWW-Authenticate", 'Basic realm="Admin Dashboard"');
    res.status(401).send("Authentication required.");
    return;
  }

  const encoded = authHeader.slice(6);
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  const separatorIndex = decoded.indexOf(":");
  const username = separatorIndex === -1 ? decoded : decoded.slice(0, separatorIndex);
  const password = separatorIndex === -1 ? "" : decoded.slice(separatorIndex + 1);

  if (username !== adminUsername || password !== adminPassword) {
    res.setHeader("WWW-Authenticate", 'Basic realm="Admin Dashboard"');
    res.status(401).send("Invalid credentials.");
    return;
  }

  next();
}

app.get("/", (req, res) => {
  trackVisit(req, res);
  sendHtml(res, "index.html");
});

app.get("/admin", requireAdmin, (req, res) => {
  sendHtml(res, "admin.html");
});

app.get("/api/form-context", (req, res) => {
  const visitorToken = issueVisitorToken(req, res);
  const storedContext = getVisitor.get(visitorToken);
  const sourceContext = mergeSourceContext(getSourceContext(req), storedContext);
  const timestamp = new Date().toISOString();

  upsertVisitor.run({ visitorToken, timestamp, ...sourceContext });
  res.json({ visitorToken, ...sourceContext });
});

app.post("/api/submit", (req, res) => {
  const { name, surname, phone, description, visitorToken, source, referrer, rawReferrer } = req.body || {};

  const cleanName = typeof name === "string" ? name.trim() : "";
  const cleanSurname = typeof surname === "string" ? surname.trim() : "";
  const cleanPhone = normalizePhone(phone);
  const cleanDescription = typeof description === "string" ? description.trim() : "";
  const storedContext =
    typeof visitorToken === "string" && visitorToken.trim() ? getVisitor.get(visitorToken.trim()) : null;
  const cleanSource = normalizeSource(source) || storedContext?.source || "direct";
  const cleanReferrer =
    typeof referrer === "string" && referrer.trim() ? referrer.trim() : storedContext?.referrer || null;
  const cleanRawReferrer =
    typeof rawReferrer === "string" && rawReferrer.trim()
      ? rawReferrer.trim()
      : storedContext?.rawReferrer || null;

  if (!cleanName || !cleanSurname || !cleanPhone || !cleanDescription) {
    res.status(400).json({ error: "All fields are required." });
    return;
  }

  if (cleanPhone.replace(/\D/g, "").length !== 12) {
    res.status(400).json({ error: "Phone number must be in Uzbekistan format." });
    return;
  }

  const timestamp = new Date().toISOString();
  const submission = {
    visitorToken: typeof visitorToken === "string" ? visitorToken : null,
    name: cleanName,
    surname: cleanSurname,
    phone: cleanPhone,
    description: cleanDescription,
    source: cleanSource,
    referrer: cleanReferrer,
    rawReferrer: cleanRawReferrer,
    status: "new",
    statusUpdatedAt: timestamp,
    timestamp
  };

  insertSubmission.run(submission);
  void sendTelegramNotification(submission).catch((error) => {
    console.error(error.message);
  });

  res.status(201).json({ ok: true });
});

app.get("/api/admin/metrics", requireAdmin, (req, res) => {
  const uniqueVisitors = db.prepare("SELECT COUNT(*) AS count FROM visitors").get().count;
  const totalVisits = db.prepare("SELECT COUNT(*) AS count FROM visits").get().count;
  const totalSubmissions = db.prepare("SELECT COUNT(*) AS count FROM submissions").get().count;
  const submittedVisitors = db
    .prepare("SELECT COUNT(DISTINCT visitor_token) AS count FROM submissions WHERE visitor_token IS NOT NULL")
    .get().count;

  const conversionRate = uniqueVisitors === 0 ? 0 : (totalSubmissions / uniqueVisitors) * 100;
  const sources = db
    .prepare(`
      SELECT source, COUNT(*) AS count
      FROM visitors
      GROUP BY source
      ORDER BY count DESC, source ASC
      LIMIT 12
    `)
    .all();
  const columns = getBoardColumns.all();
  const statusCountsRaw = db
    .prepare(`
      SELECT status, COUNT(*) AS count
      FROM submissions
      GROUP BY status
    `)
    .all();
  const statusCounts = {
    new: 0,
    talked: 0,
    notAnswered: 0,
    completed: 0
  };
  const columnCounts = {};

  for (const column of columns) {
    columnCounts[column.columnKey] = 0;
  }

  for (const row of statusCountsRaw) {
    columnCounts[row.status] = row.count;
    if (row.status === "new") {
      statusCounts.new = row.count;
    } else if (row.status === "talked") {
      statusCounts.talked = row.count;
    } else if (row.status === "not_answered") {
      statusCounts.notAnswered = row.count;
    } else if (row.status === "completed") {
      statusCounts.completed = row.count;
    }
  }

  res.json({
    uniqueVisitors,
    totalVisits,
    totalSubmissions,
    submittedVisitors,
    conversionRate: Number(conversionRate.toFixed(1)),
    sources,
    statusCounts,
    columnCounts
  });
});

app.get("/api/admin/columns", requireAdmin, (req, res) => {
  res.json({ columns: getBoardColumns.all() });
});

app.post("/api/admin/columns", requireAdmin, (req, res) => {
  const name = normalizeColumnName(req.body?.name);
  if (!name) {
    res.status(400).json({ error: "Column name is required." });
    return;
  }

  if (name.length > 40) {
    res.status(400).json({ error: "Column name is too long." });
    return;
  }

  const columnKey = createUniqueColumnKey(name);
  const position = getMaxBoardColumnPosition.get().maxPosition + 1;
  createBoardColumn.run({
    columnKey,
    name,
    position,
    createdAt: new Date().toISOString()
  });

  res.status(201).json({ ok: true, column: getBoardColumnByKey.get(columnKey) });
});

app.patch("/api/admin/columns/:columnKey", requireAdmin, (req, res) => {
  const columnKey = typeof req.params.columnKey === "string" ? req.params.columnKey.trim() : "";
  const column = getBoardColumnByKey.get(columnKey);
  if (!column) {
    res.status(404).json({ error: "Column not found." });
    return;
  }

  const hasName = typeof req.body?.name === "string";
  const hasArchived = typeof req.body?.archived === "boolean";

  if (!hasName && !hasArchived) {
    res.status(400).json({ error: "Nothing to update." });
    return;
  }

  if (hasName) {
    const name = normalizeColumnName(req.body?.name);
    if (!name) {
      res.status(400).json({ error: "Column name is required." });
      return;
    }

    if (name.length > 40) {
      res.status(400).json({ error: "Column name is too long." });
      return;
    }

    renameBoardColumn.run({ columnKey, name });
  }

  if (hasArchived) {
    updateBoardColumnArchiveState.run({
      columnKey,
      archived: req.body.archived ? 1 : 0
    });
  }

  res.json({ ok: true, column: getBoardColumnByKey.get(columnKey) });
});

app.delete("/api/admin/columns/:columnKey", requireAdmin, (req, res) => {
  const columnKey = typeof req.params.columnKey === "string" ? req.params.columnKey.trim() : "";
  const column = getBoardColumnByKey.get(columnKey);
  if (!column) {
    res.status(404).json({ error: "Column not found." });
    return;
  }

  if (column.columnKey === "new") {
    res.status(400).json({ error: "The New column cannot be deleted." });
    return;
  }

  const transaction = db.transaction(() => {
    deleteSubmissionsByStatus.run(columnKey);
    deleteBoardColumn.run(columnKey);
  });

  transaction();
  res.json({ ok: true });
});

app.get("/api/admin/submissions", requireAdmin, (req, res) => {
  const submissions = db
    .prepare(`
      SELECT
        id,
        name,
        surname,
        phone,
        description,
        source,
        referrer,
        raw_referrer AS rawReferrer,
        status,
        status_updated_at AS statusUpdatedAt,
        created_at AS createdAt
      FROM submissions
      ORDER BY datetime(status_updated_at) DESC, datetime(created_at) DESC
      LIMIT 250
    `)
    .all();

  res.json({ submissions });
});

app.patch("/api/admin/submissions/:id/status", requireAdmin, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid submission id." });
    return;
  }

  const status = normalizeStatus(req.body?.status);
  const timestamp = new Date().toISOString();
  const result = updateSubmissionStatus.run({ id, status, timestamp });

  if (result.changes === 0) {
    res.status(404).json({ error: "Lead not found." });
    return;
  }

  res.json({ ok: true, status, statusUpdatedAt: timestamp });
});

app.delete("/api/admin/submissions/:id", requireAdmin, (req, res) => {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) {
    res.status(400).json({ error: "Invalid submission id." });
    return;
  }

  const result = deleteSubmission.run(id);
  if (result.changes === 0) {
    res.status(404).json({ error: "Lead not found." });
    return;
  }

  res.json({ ok: true });
});

app.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
});
