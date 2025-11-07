const path = require('path');
const http = require('http');
const express = require('express');
const Database = require('better-sqlite3');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const WebSocket = require('ws');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const MAX_MSG_SIZE = 2 * 1024; // 2KB per WS message
const ACTION_LIMIT = { windowMs: 10_000, max: 20 }; // 20 actions / 10s

// DB setup
const db = new Database(path.join(__dirname, 'data.db'));
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  username TEXT PRIMARY KEY,
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  createdAt INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content TEXT NOT NULL,
  owner TEXT NOT NULL,
  createdAt INTEGER NOT NULL,
  updatedAt INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  username TEXT,
  action TEXT NOT NULL,
  payload TEXT
);
`);

const insertUser = db.prepare('INSERT INTO users (username,salt,hash,createdAt) VALUES (?,?,?,?)');
const getUser = db.prepare('SELECT * FROM users WHERE username=?');
const insertItem = db.prepare('INSERT INTO items (content,owner,createdAt,updatedAt) VALUES (?,?,?,?)');
const updateItem = db.prepare('UPDATE items SET content=?, updatedAt=? WHERE id=? AND owner=?');
const deleteItem = db.prepare('DELETE FROM items WHERE id=? AND owner=?');
const getItems = db.prepare('SELECT id, content, owner, createdAt, updatedAt FROM items ORDER BY id ASC');
const insertLog = db.prepare('INSERT INTO audit_logs (ts,username,action,payload) VALUES (?,?,?,?)');
const getRecentLogs = db.prepare('SELECT ts, username, action, payload FROM audit_logs ORDER BY id DESC LIMIT 50');

function pbkdf2(password, salt) {
  return crypto.pbkdf2Sync(password, salt, 100_000, 32, 'sha256').toString('hex');
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = pbkdf2(password, salt);
  return { salt, hash };
}
function verifyPassword(password, user) {
  const h = pbkdf2(password, user.salt);
  return crypto.timingSafeEqual(Buffer.from(h, 'hex'), Buffer.from(user.hash, 'hex'));
}
function sanitize(text) {
  const noTags = String(text).replace(/<[^>]*>/g, '');
  return noTags.trim().slice(0, 200);
}
function validUsername(u) {
  return /^[a-zA-Z0-9_]{3,20}$/.test(u);
}

// Express app
const app = express();
app.use(express.json({ limit: '16kb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.post('/api/register', (req, res) => {
  const { username, password } = req.body || {};
  if (!validUsername(username) || typeof password !== 'string' || password.length < 6) {
    return res.status(400).json({ error: 'Invalid username or password' });
  }
  if (getUser.get(username)) return res.status(409).json({ error: 'User exists' });
  const { salt, hash } = hashPassword(password);
  insertUser.run(username, salt, hash, Date.now());
  insertLog.run(Date.now(), username, 'register', null);
  const token = jwt.sign({ sub: username }, JWT_SECRET, { expiresIn: '2h' });
  res.json({ token, username });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const user = getUser.get(username);
  if (!user || !verifyPassword(password, user)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  const token = jwt.sign({ sub: username }, JWT_SECRET, { expiresIn: '2h' });
  insertLog.run(Date.now(), username, 'login', null);
  res.json({ token, username });
});

let metrics = {
  totalConnections: 0,
  currentConnections: 0,
  messagesProcessed: 0
};

app.get('/metrics', (_req, res) => {
  res.json(metrics);
});

app.get('/logs', (_req, res) => {
  const rows = getRecentLogs.all().map(r => ({
    ts: r.ts,
    username: r.username,
    action: r.action,
    payload: r.payload ? JSON.parse(r.payload) : null
  }));
  res.json(rows);
});

const server = http.createServer(app);

// WebSocket
const wss = new WebSocket.Server({ server });
const clients = new Map(); // ws -> { username, latency, authenticated, rate: number[] }
const userSockets = new Map(); // username -> Set<ws>

function broadcast(data) {
  const msg = JSON.stringify(data);
  for (const ws of wss.clients) {
    if (ws.readyState === WebSocket.OPEN) ws.send(msg);
  }
}
function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}
function updateUsersPresence() {
  const users = [...userSockets.keys()];
  broadcast({ type: 'users', users });
}
function allowAction(username) {
  const now = Date.now();
  let arr = rateWindows.get(username);
  if (!arr) { arr = []; rateWindows.set(username, arr); }
  const from = now - ACTION_LIMIT.windowMs;
  while (arr.length && arr[0] < from) arr.shift();
  if (arr.length >= ACTION_LIMIT.max) return false;
  arr.push(now);
  return true;
}
const rateWindows = new Map(); // username -> timestamps[]

function initialSync(ws) {
  const items = getItems.all();
  send(ws, { type: 'sync', items });
}

function safeParse(str) {
  if (str.length > MAX_MSG_SIZE) return null;
  try { return JSON.parse(str); } catch { return null; }
}

function record(action, username, payload) {
  insertLog.run(Date.now(), username || null, action, payload ? JSON.stringify(payload) : null);
}

wss.on('connection', (ws) => {
  metrics.totalConnections++;
  metrics.currentConnections++;
  clients.set(ws, { authenticated: false, latency: null });

  const authTimer = setTimeout(() => {
    if (!clients.get(ws)?.authenticated) ws.close(4001, 'Auth timeout');
  }, 5000);

  ws.on('message', (raw) => {
    metrics.messagesProcessed++;
    const msg = safeParse(String(raw));
    if (!msg || typeof msg !== 'object') return ws.close(1003, 'Invalid message');

    const state = clients.get(ws);
    if (!state) return;

    // Heartbeat
    if (msg.type === 'pong' && typeof msg.t === 'number') {
      state.latency = Date.now() - msg.t;
      return;
    }

    if (msg.type === 'auth') {
      try {
        const { token } = msg;
        const decoded = jwt.verify(token, JWT_SECRET);
        state.authenticated = true;
        state.username = decoded.sub;
        clearTimeout(authTimer);
        let set = userSockets.get(state.username);
        if (!set) { set = new Set(); userSockets.set(state.username, set); }
        set.add(ws);
        record('ws_auth', state.username, null);
        send(ws, { type: 'auth_ok', username: state.username });
        initialSync(ws);
        updateUsersPresence();
      } catch {
        return ws.close(4002, 'Invalid token');
      }
      return;
    }

    if (!state.authenticated) return ws.close(4003, 'Not authenticated');

    const username = state.username;
    if (!allowAction(username)) {
      return send(ws, { type: 'error', error: 'Rate limit exceeded' });
    }

    if (msg.type === 'add_item') {
      const content = sanitize(msg.content);
      if (!content) return send(ws, { type: 'error', error: 'Invalid content' });
      const now = Date.now();
      const info = insertItem.run(content, username, now, now);
      const item = { id: info.lastInsertRowid, content, owner: username, createdAt: now, updatedAt: now };
      record('add_item', username, { id: item.id });
      broadcast({ type: 'item_added', item });
      return;
    }

    if (msg.type === 'update_item') {
      const id = Number(msg.id);
      const content = sanitize(msg.content);
      if (!Number.isInteger(id) || !content) return send(ws, { type: 'error', error: 'Invalid input' });
      const now = Date.now();
      const res = updateItem.run(content, now, id, username);
      if (res.changes === 0) return send(ws, { type: 'error', error: 'Not found or not owner' });
      record('update_item', username, { id });
      broadcast({ type: 'item_updated', item: { id, content, owner: username, updatedAt: now } });
      return;
    }

    if (msg.type === 'delete_item') {
      const id = Number(msg.id);
      if (!Number.isInteger(id)) return send(ws, { type: 'error', error: 'Invalid id' });
      const res = deleteItem.run(id, username);
      if (res.changes === 0) return send(ws, { type: 'error', error: 'Not found or not owner' });
      record('delete_item', username, { id });
      broadcast({ type: 'item_deleted', id });
      return;
    }

    // Unknown
    send(ws, { type: 'error', error: 'Unknown type' });
  });

  ws.on('close', () => {
    metrics.currentConnections = Math.max(0, metrics.currentConnections - 1);
    const st = clients.get(ws);
    if (st?.username) {
      const set = userSockets.get(st.username);
      if (set) {
        set.delete(ws);
        if (!set.size) userSockets.delete(st.username);
      }
      updateUsersPresence();
    }
    clients.delete(ws);
  });
});

// Heartbeat ping
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.readyState === WebSocket.OPEN) {
      send(ws, { type: 'ping', t: Date.now() });
    }
  }
}, 15000);

server.listen(PORT, () => {
  console.log(`Server on http://localhost:${PORT}`);
});
