'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const support = require('./support');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const JSON_FILE = path.join(DATA_DIR, 'db.json');
const PHOTO_DIR = path.join(DATA_DIR, 'photos');
const BCRYPT_ROUNDS = 10;
// never pull the photo BYTEA on ordinary user lookups (it is served separately via /api/avatar)
const UCOLS = 'id,username,username_norm,password_hash,guest_key,pub_id,name,avatar,bg,fx,pendant,skins,created_at,updated_at,veto_cards,google_sub,apple_sub,email,support_benefits,support_frames,economy,(photo IS NOT NULL) AS has_photo';
const UCOLS_U = UCOLS.split(',').map(c => c.startsWith('(') ? '(u.photo IS NOT NULL) AS has_photo' : 'u.' + c).join(',');

let mode = 'json';
let pool = null;
let mem = { users: [], sessions: [], games: [], stats: {} };

function hashTok(t) { return crypto.createHash('sha256').update(String(t)).digest('hex'); }
// Public seat id for a user id (same derivation as server.js pubId):
// sha256(userId) truncated to 10 hex chars. Seats, bubbles, say-lines and
// emotes all carry this, never the internal id.
function pubIdOf(id) { return crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 10); }
function newId() { return crypto.randomUUID(); }
function newToken() { return crypto.randomBytes(32).toString('hex'); }

async function init() {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: url, ssl: url.includes('localhost') ? false : { rejectUnauthorized: false }, max: 8, idleTimeoutMillis: 300000, keepAlive: true });
    const c = await pool.connect();
    try {
      await c.query(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          username TEXT UNIQUE,
          username_norm TEXT UNIQUE,
          password_hash TEXT,
          guest_key TEXT UNIQUE,
          pub_id TEXT UNIQUE,
          name TEXT NOT NULL DEFAULT '',
          avatar TEXT NOT NULL DEFAULT 'fox',
          bg TEXT NOT NULL DEFAULT '#f3d9a4',
          fx TEXT NOT NULL DEFAULT 'spot',
          pendant TEXT NOT NULL DEFAULT 'none',
          skins JSONB NOT NULL DEFAULT '{}',
          photo BYTEA,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          expires_at TIMESTAMPTZ NOT NULL
        );
        CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
        CREATE TABLE IF NOT EXISTS games (
          gid TEXT PRIMARY KEY,
          room TEXT,
          started_at TIMESTAMPTZ,
          ended_at TIMESTAMPTZ,
          n INT,
          winner TEXT,
          reason TEXT,
          settings JSONB,
          players JSONB,
          quests JSONB,
          rounds JSONB,
          lady_log JSONB,
          assassin_target TEXT,
          scores JSONB,
          mvp TEXT,
          runner_up TEXT,
          highlights JSONB,
          pids TEXT[]
        );
        CREATE INDEX IF NOT EXISTS games_pids_idx ON games USING GIN (pids);
        CREATE INDEX IF NOT EXISTS games_ended_idx ON games (ended_at DESC);
        ALTER TABLE users ADD COLUMN IF NOT EXISTS pub_id TEXT UNIQUE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS veto_cards INT NOT NULL DEFAULT 1;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT UNIQUE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS apple_sub TEXT UNIQUE;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS support_benefits JSONB NOT NULL DEFAULT '[]';
        ALTER TABLE users ADD COLUMN IF NOT EXISTS support_frames JSONB;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS economy JSONB NOT NULL DEFAULT '{}'::jsonb;
        CREATE TABLE IF NOT EXISTS support_payments (
          ref TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          event_id TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS support_payments_user_idx ON support_payments(user_id);
        ALTER TABLE games ADD COLUMN IF NOT EXISTS review JSONB;
        ALTER TABLE games ADD COLUMN IF NOT EXISTS lady_start TEXT;
        ALTER TABLE games ADD COLUMN IF NOT EXISTS lady_used JSONB;
        CREATE TABLE IF NOT EXISTS user_stats (
          user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          played INT NOT NULL DEFAULT 0,
          won INT NOT NULL DEFAULT 0,
          mvp INT NOT NULL DEFAULT 0,
          roles JSONB NOT NULL DEFAULT '{}'
        );
        CREATE TABLE IF NOT EXISTS rooms_state (
          code TEXT PRIMARY KEY,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS reports (
          id TEXT PRIMARY KEY,
          reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          target_pub TEXT NOT NULL,
          target_user_id TEXT,
          target_name TEXT NOT NULL DEFAULT '',
          reason TEXT NOT NULL,
          note TEXT NOT NULL DEFAULT '',
          room TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'open',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS reports_target_idx ON reports(reporter_id, target_pub, created_at DESC);
        CREATE TABLE IF NOT EXISTS blocks (
          blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          blocked_pub TEXT NOT NULL,
          blocked_user_id TEXT,
          blocked_name TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          PRIMARY KEY (blocker_id, blocked_pub)
        );
      `);
      mode = 'pg';
      console.log('DB: postgres');
    } finally { c.release(); }
  } else {
    fs.mkdirSync(PHOTO_DIR, { recursive: true });
    try { mem = JSON.parse(fs.readFileSync(JSON_FILE, 'utf8')); } catch (e) { /* fresh */ }
    mem.users = mem.users || []; mem.sessions = mem.sessions || []; mem.games = mem.games || []; mem.stats = mem.stats || {}; mem.rooms = mem.rooms || {}; mem.supportPayments = mem.supportPayments || []; mem.reports = mem.reports || []; mem.blocks = mem.blocks || [];
    mode = 'json';
    console.log('DB: local json at', JSON_FILE);
  }
}

let saveTimer;
function saveJson() {
  if (mode !== 'json') return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      const tmp = JSON_FILE + '.tmp';
      const copy = { ...mem, users: mem.users.map(u => { const { photo, ...r } = u; return r; }) };
      fs.writeFileSync(tmp, JSON.stringify(copy));
      fs.renameSync(tmp, JSON_FILE);
    } catch (e) { console.error('json save', e.message); }
  }, 200);
}

// Exactly one GM: the account whose verified Google email equals GM_EMAIL
// (fallback dickkai2209@gmail.com), or whose id equals GM_USER_ID.
// No API or UI can grant this; it is derived only from server env + verified identity.
const GM_EMAIL_DEFAULT = 'dickkai2209@gmail.com';
function isGM(u) {
  if (!u) return false;
  const em = (process.env.GM_EMAIL || GM_EMAIL_DEFAULT).trim().toLowerCase(), gid = (process.env.GM_USER_ID || '').trim();
  return !!((gid && u.id === gid) || (em && u.google_sub && (u.email || '').toLowerCase() === em));
}
function pubUser(u) {
  if (!u) return null;
  return {
    gm: isGM(u),
    id: u.id, username: u.username || null, guest: !u.username && !u.google_sub && !u.apple_sub,
    google: !!u.google_sub, apple: !!u.apple_sub, email: u.email || null,
    vetoCards: u.veto_cards == null ? 1 : u.veto_cards,
    name: u.name, avatar: u.avatar, bg: u.bg, fx: u.fx, pendant: u.pendant,
    benefits: support.normalizeBenefits(u.support_benefits),
    supportFrames: support.framesState(u.support_frames),
    skins: typeof u.skins === 'string' ? JSON.parse(u.skins) : (u.skins || {}),
    hasPhoto: u.avatar === 'photo' || !!(u.has_photo || u.photo || (mode === 'json' && fs.existsSync(path.join(PHOTO_DIR, u.id + '.webp')))),
    photoUrl: u.avatar === 'photo' ? `/api/avatar/${u.id}?v=${u.updated_at ? new Date(u.updated_at).getTime() : 0}` : null,
  };
}

async function getUser(id) {
  if (mode === 'pg') return (await pool.query(`SELECT ${UCOLS} FROM users WHERE id=$1`, [id])).rows[0] || null;
  return mem.users.find(u => u.id === id) || null;
}
async function getUserByUsername(name) {
  const n = String(name || '').trim();
  const norm = n.toLowerCase();
  if (mode === 'pg') return (await pool.query(`SELECT ${UCOLS} FROM users WHERE username_norm=$1`, [norm])).rows[0] || null;
  return mem.users.find(u => u.username_norm === norm) || null;
}
async function getUserByPubId(pub) {
  if (!pub) return null;
  if (mode === 'pg') return (await pool.query(`SELECT ${UCOLS} FROM users WHERE pub_id=$1`, [pub])).rows[0] || null;
  return mem.users.find(u => u.pub_id === pub) || null;
}
async function getUserByGuestKey(key) {
  if (!key) return null;
  if (mode === 'pg') return (await pool.query(`SELECT ${UCOLS} FROM users WHERE guest_key=$1`, [key])).rows[0] || null;
  return mem.users.find(u => u.guest_key === key) || null;
}
async function getUserByToken(raw) {
  if (!raw) return null;
  const h = hashTok(raw);
  if (mode === 'pg') {
    const r = await pool.query(`SELECT ${UCOLS_U} FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at > now()`, [h]);
    return r.rows[0] || null;
  }
  const s = mem.sessions.find(x => x.token_hash === h && new Date(x.expires_at) > new Date());
  return s ? mem.users.find(u => u.id === s.user_id) : null;
}

async function findExistingIdentity(key) {
  const k = String(key || '').trim();
  if (k.length < 8 || k.length > 80) return null;
  return await getUser(k) || await getUserByPubId(k) || await getUserByGuestKey(k);
}
async function createGuest({ guestKey, name, avatar, bg, fx, pendant, skins }) {
  const key = String(guestKey || '').trim();
  const existing = await findExistingIdentity(key);
  if (existing) return existing;
  const id = newId();
  const pub = require('crypto').createHash('sha256').update(id).digest('hex').slice(0, 10);
  // Support cosmetics are never accepted at account creation. A webhook is the only grant.
  if (pendant === 'coffee') pendant = 'none';
  if (fx === 'silver') fx = 'spot';
  const u = {
    id, username: null, username_norm: null, password_hash: null, guest_key: key, pub_id: pub,
    name: name || '', avatar: avatar || 'fox', bg: bg || '#f3d9a4', fx: fx || 'spot',
    pendant: pendant || 'none', skins: skins || {}, support_benefits: [], support_frames: null, veto_cards: 1, created_at: new Date().toISOString(),
  };
  try {
    if (mode === 'pg') {
      await pool.query(
        `INSERT INTO users (id,guest_key,pub_id,name,avatar,bg,fx,pendant,skins) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [u.id, u.guest_key, u.pub_id, u.name, u.avatar, u.bg, u.fx, u.pendant, JSON.stringify(u.skins || {})]
      );
    } else { mem.users.push(u); saveJson(); }
  } catch (e) {
    const again = await findExistingIdentity(key);
    if (again) return again;
    throw e;
  }
  return u;
}

async function updateUser(id, fields) {
  const allow = ['name', 'avatar', 'bg', 'fx', 'pendant', 'skins'];
  const sets = {};
  for (const k of allow) if (k in fields) sets[k] = fields[k];
  if (!Object.keys(sets).length) return getUser(id);
  if (mode === 'pg') {
    const keys = Object.keys(sets);
    const vals = keys.map(k => k === 'skins' ? JSON.stringify(sets[k] || {}) : sets[k]);
    const sql = keys.map((k, i) => `${k}=$${i + 2}`).join(',');
    await pool.query(`UPDATE users SET ${sql}, updated_at=now() WHERE id=$1`, [id, ...vals]);
  } else {
    const u = mem.users.find(x => x.id === id); if (u) Object.assign(u, sets); saveJson();
  }
  return getUser(id);
}

async function setPhoto(id, buf) {
  if (mode === 'pg') {
    await pool.query(`UPDATE users SET photo=$2, avatar='photo', updated_at=now() WHERE id=$1`, [id, buf]);
  } else {
    fs.mkdirSync(PHOTO_DIR, { recursive: true });
    fs.writeFileSync(path.join(PHOTO_DIR, id + '.webp'), buf);
    const u = mem.users.find(x => x.id === id); if (u) { u.avatar = 'photo'; u.updated_at = new Date().toISOString(); } saveJson();
  }
}
async function getPhoto(id) {
  if (mode === 'pg') {
    const r = await pool.query('SELECT photo FROM users WHERE id=$1', [id]);
    return r.rows[0] && r.rows[0].photo ? r.rows[0].photo : null;
  }
  const p = path.join(PHOTO_DIR, id + '.webp');
  return fs.existsSync(p) ? fs.readFileSync(p) : null;
}

function validUsername(s) {
  s = String(s || '').trim();
  const chars = Array.from(s);
  if (chars.length < 2 || chars.length > 10) return '帳號須為 2 至 10 個字';
  if (!/^[\u4e00-\u9fffA-Za-z0-9_]+$/.test(s)) return '帳號只能用中文、英文字母、數字或底線';
  return null;
}
function validPassword(s) {
  s = String(s || '');
  if (s.length < 4 || s.length > 64) return '密碼或 PIN 須為 4 至 64 個字（PIN 可用 4–6 位數字）';
  return null;
}

async function registerOrUpgrade(user, username, password) {
  const e1 = validUsername(username), e2 = validPassword(password);
  if (e1) throw new Error(e1);
  if (e2) throw new Error(e2);
  const taken = await getUserByUsername(username);
  if (taken && taken.id !== user.id) throw new Error('此帳號已被使用');
  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const norm = username.trim().toLowerCase();
  if (mode === 'pg') {
    await pool.query(`UPDATE users SET username=$2, username_norm=$3, password_hash=$4, updated_at=now() WHERE id=$1`, [user.id, username.trim(), norm, hash]);
  } else {
    const u = mem.users.find(x => x.id === user.id);
    if (u) { u.username = username.trim(); u.username_norm = norm; u.password_hash = hash; }
    saveJson();
  }
  return getUser(user.id);
}

async function verifyLogin(username, password) {
  const u = await getUserByUsername(username);
  if (!u || !u.password_hash) return null;
  const ok = await bcrypt.compare(String(password || ''), u.password_hash);
  return ok ? u : null;
}

async function createSession(userId) {
  const raw = newToken();
  const exp = new Date(Date.now() + 400 * 24 * 3600 * 1000); // ~13 months
  if (mode === 'pg') {
    await pool.query(`INSERT INTO sessions (token_hash,user_id,expires_at) VALUES ($1,$2,$3)`, [hashTok(raw), userId, exp.toISOString()]);
  } else {
    mem.sessions.push({ token_hash: hashTok(raw), user_id: userId, expires_at: exp.toISOString() });
    if (mem.sessions.length > 5000) mem.sessions = mem.sessions.slice(-4000);
    saveJson();
  }
  return raw;
}
async function deleteSession(raw) {
  const h = hashTok(raw);
  if (mode === 'pg') await pool.query('DELETE FROM sessions WHERE token_hash=$1', [h]);
  else { mem.sessions = mem.sessions.filter(s => s.token_hash !== h); saveJson(); }
}

const J = (v) => v === undefined ? null : JSON.stringify(v);
function roleSeenAt(rec) {
  const t = rec && rec.endedAt;
  const n = t instanceof Date ? t.getTime() : (typeof t === 'string' ? Date.parse(t) : Number(t));
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : Date.now();
}
function roleFromGame(game, userId) {
  const pids = Array.isArray(game && game.pids) ? game.pids : [];
  const players = Array.isArray(game && game.players) ? game.players : [];
  const i = pids.indexOf(userId);
  if (i < 0) return '';
  const p = players[i];
  return p && p.role ? String(p.role) : '';
}
// Finished games already store the dealt role. user_stats.roles[role].played is that
// count, and camp is the role's printed side (not a switched Lancelot side).
// `at` is the latest counted game's end time for that role, used only to break
// most-drawn ties. Older rows may lack `at`; we fill it from stored games and
// never invent a played count. Games that were not kept (the json file only
// holds the latest 2000) and early ends (winner none, never counted) stay unstamped.
async function gamesForRoleStamp(userId) {
  if (mode === 'pg') {
    const r = await pool.query(
      `SELECT players, pids, ended_at, winner FROM games WHERE $1 = ANY(pids) AND winner IS DISTINCT FROM 'none'`,
      [userId]
    );
    return r.rows.map(row => ({ players: row.players, pids: row.pids, endedAt: row.ended_at, winner: row.winner }));
  }
  return (mem.games || []).filter(g => g && g.winner !== 'none' && Array.isArray(g.pids) && g.pids.includes(userId));
}
async function persistRoleSeen(userId, seen) {
  const entries = Object.entries(seen || {}).filter(([, at]) => at > 0);
  if (!entries.length) return;
  if (mode === 'pg') {
    for (const [role, at] of entries) {
      await pool.query(
        `UPDATE user_stats
         SET roles = jsonb_set(roles, ARRAY[$2, 'at'], to_jsonb($3::bigint), true)
         WHERE user_id = $1
           AND roles ? $2
           AND jsonb_typeof(roles->$2) = 'object'
           AND COALESCE(roles->$2->>'at', '') = ''`,
        [userId, role, at]
      );
    }
    return;
  }
  const s = mem.stats[userId];
  if (!s || !s.roles) return;
  let changed = false;
  for (const [role, at] of entries) {
    if (!s.roles[role] || typeof s.roles[role] !== 'object') continue;
    if (Number(s.roles[role].at) > 0) continue;
    s.roles[role].at = at;
    changed = true;
  }
  if (changed) saveJson();
}
async function stampMissingRoleTimes(userId, roles) {
  if (!roles || typeof roles !== 'object') return roles || {};
  const missing = Object.keys(roles).filter(k => (Number(roles[k] && roles[k].played) || 0) > 0 && !(Number(roles[k].at) > 0));
  if (!missing.length) return roles;
  const seen = {};
  for (const g of await gamesForRoleStamp(userId)) {
    const role = roleFromGame(g, userId);
    if (!role || !missing.includes(role)) continue;
    const at = roleSeenAt(g);
    if (!seen[role] || at > seen[role]) seen[role] = at;
  }
  let stamped = false;
  for (const role of missing) {
    if (!(seen[role] > 0) || !roles[role] || typeof roles[role] !== 'object' || Number(roles[role].at) > 0) continue;
    roles[role].at = seen[role];
    stamped = true;
  }
  if (!stamped) return roles;
  if (mode === 'pg') await persistRoleSeen(userId, seen);
  else saveJson();
  return roles;
}
async function saveGame(rec) {
  if (mode === 'pg') {
    const ins = await pool.query(
      `INSERT INTO games (gid,room,started_at,ended_at,n,winner,reason,settings,players,quests,rounds,lady_log,assassin_target,scores,mvp,runner_up,highlights,pids,review,lady_start,lady_used)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
       ON CONFLICT (gid) DO NOTHING RETURNING gid`,
      [rec.gid, rec.room, rec.startedAt ? new Date(rec.startedAt) : null, rec.endedAt ? new Date(rec.endedAt) : new Date(), rec.n, rec.winner, rec.reason, J(rec.settings), J(rec.players), J(rec.quests), J(rec.rounds), J(rec.ladyLog), rec.assassinTarget, J(rec.scores), rec.mvp, rec.runnerUp, J(rec.highlights), rec.pids, J(rec.review || null), rec.ladyStartId || null, J(rec.ladyUsed || [])]
    );
    if (!ins.rowCount) return;
    for (const pid of rec.winner === 'none' ? [] : rec.pids) {
      const st = rec.players[rec.pids.indexOf(pid)];
      if (!st) continue;
      const won = (st.winsWith || st.side) === rec.winner;
      if (won) await pool.query('UPDATE users SET veto_cards = LEAST(COALESCE(veto_cards,0) + 1, 30) WHERE id=$1', [pid]);
      await pool.query(
        `INSERT INTO user_stats (user_id,played,won,mvp,roles) VALUES ($1,1,$2,$3,$4)
         ON CONFLICT (user_id) DO UPDATE SET
           played = user_stats.played + 1,
           won = user_stats.won + $2,
           mvp = user_stats.mvp + $3,
           roles = user_stats.roles`,
        [pid, won ? 1 : 0, rec.mvpPid === pid ? 1 : 0, '{}']
      );
      // update roles jsonb
      const cur = (await pool.query('SELECT roles FROM user_stats WHERE user_id=$1', [pid])).rows[0];
      const roles = cur.roles || {};
      const r = roles[st.role] || { played: 0, won: 0 };
      r.played++; if (won) r.won++;
      if (st.role) r.at = roleSeenAt(rec);
      roles[st.role] = r;
      await pool.query('UPDATE user_stats SET roles=$2 WHERE user_id=$1', [pid, J(roles)]);
    }
  } else {
    if (mem.games.some(g => g.gid === rec.gid)) return;
    mem.games.push(rec);
    if (mem.games.length > 2000) mem.games.splice(0, mem.games.length - 2000);
    for (const pid of rec.winner === 'none' ? [] : rec.pids) {
      const st = rec.players[rec.pids.indexOf(pid)]; if (!st) continue;
      const won = (st.winsWith || st.side || (st.role === 'unfaithful' ? 'evil' : require('./rules').ROLE_SIDE[st.role])) === rec.winner;
      const s = mem.stats[pid] || (mem.stats[pid] = { played: 0, won: 0, mvp: 0, roles: {} });
      const r = s.roles[st.role] || (s.roles[st.role] = { played: 0, won: 0 });
      s.played++; r.played++; if (won) { s.won++; r.won++; }
      if (st.role) r.at = roleSeenAt(rec);
      if (rec.mvpPid === pid) s.mvp = (s.mvp || 0) + 1;
      if (won) { const u = mem.users.find(x => x.id === pid); if (u) u.veto_cards = Math.min((u.veto_cards == null ? 1 : u.veto_cards) + 1, 30); }
    }
    saveJson();
  }
}

async function listHistory(userId) {
  if (mode === 'pg') {
    const r = await pool.query(`SELECT * FROM games WHERE $1 = ANY(pids) ORDER BY ended_at DESC LIMIT 50`, [userId]);
    return r.rows.map(rowToGame);
  }
  return mem.games.filter(g => g.pids.includes(userId)).slice(-50).reverse();
}
// GM-only: every completed game, newest first, regardless of who played.
async function listAllHistory(limit = 100) {
  const n = Math.max(1, Math.min(100, limit | 0 || 100));
  if (mode === 'pg') {
    const r = await pool.query(`SELECT * FROM games ORDER BY ended_at DESC LIMIT $1`, [n]);
    return r.rows.map(rowToGame);
  }
  return mem.games.slice(-n).reverse().map(rowToGame);
}
async function getGame(gid) {
  if (mode === 'pg') {
    const r = await pool.query('SELECT * FROM games WHERE gid=$1', [gid]);
    return r.rows[0] ? rowToGame(r.rows[0]) : null;
  }
  return mem.games.find(g => g.gid === gid) || null;
}
function rowToGame(r) {
  return {
    gid: r.gid, room: r.room, startedAt: r.started_at || r.startedAt, endedAt: r.ended_at || r.endedAt,
    n: r.n, winner: r.winner, reason: r.reason, settings: r.settings, players: r.players,
    quests: r.quests, rounds: r.rounds, ladyLog: r.lady_log || r.ladyLog, assassinTarget: r.assassin_target || r.assassinTarget,
    scores: r.scores, mvp: r.mvp, runnerUp: r.runner_up || r.runnerUp, highlights: r.highlights, pids: r.pids,
    review: r.review, ladyStartId: r.lady_start || r.ladyStartId || null, ladyUsed: r.lady_used || r.ladyUsed || [],
  };
}
async function getStats(userId) {
  let row;
  if (mode === 'pg') {
    const r = await pool.query('SELECT * FROM user_stats WHERE user_id=$1', [userId]);
    row = r.rows[0] || { played: 0, won: 0, mvp: 0, roles: {} };
  } else {
    row = mem.stats[userId] || { played: 0, won: 0, mvp: 0, roles: {} };
  }
  if (row.roles && typeof row.roles === 'string') {
    try { row.roles = JSON.parse(row.roles); } catch (e) { row.roles = {}; }
  }
  row.roles = await stampMissingRoleTimes(userId, row.roles || {});
  return row;
}

const economyLocks = new Map();
async function withEconomy(id, fn) {
  const prev = economyLocks.get(id) || Promise.resolve();
  let release;
  const gate = new Promise(r => { release = r; });
  const tail = prev.then(() => gate, () => gate);
  economyLocks.set(id, tail);
  await prev.catch(() => {});
  try { return await fn(); }
  finally { release(); if (economyLocks.get(id) === tail) economyLocks.delete(id); }
}
async function getEconomy(id) {
  const u = await getUser(id);
  let raw = u && u.economy;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { raw = null; } }
  return require('./companions').normalize(raw);
}
async function saveEconomy(id, econ) {
  const clean = require('./companions').normalize(econ);
  if (mode === 'pg') await pool.query(`UPDATE users SET economy=$2::jsonb, updated_at=now() WHERE id=$1`, [id, JSON.stringify(clean)]);
  else {
    const u = mem.users.find(x => x.id === id);
    if (u) u.economy = clean;
    saveJson();
  }
  return clean;
}
// One-time +2000 registration bonus (see companions.grantRegistrationBonus).
// Idempotent via the economy's regBonus flag: a username change, a Google
// link after a username registration, or a repeat Google login never pays
// twice. Serialised through withEconomy so concurrent register/link calls
// cannot double-grant. Returns true only when the bonus was paid now.
async function grantRegistrationBonus(id) {
  return withEconomy(id, async () => {
    const econ = await getEconomy(id);
    const r = require('./companions').grantRegistrationBonus(econ);
    if (r.granted) await saveEconomy(id, r.state);
    return r.granted;
  });
}
// Backfill for accounts registered before the +2000 bonus existed (commit
// 6232025): a registered account whose economy has never had regBonus set
// gets +2000 once, the first time it logs in or loads its session. Guests
// never get it (no username, no Google link); accounts that already got
// the bonus (v142+ registrations, or a Google link/create) are skipped by
// the same regBonus flag, so this reuses grantRegistrationBonus and stays
// idempotent and serialised. GM accounts follow the same rule (their
// stored balance still gains +2000; the ∞ display is unaffected).
async function backfillRegistrationBonus(id) {
  return withEconomy(id, async () => {
    const u = await getUser(id);
    if (!u || (!u.username && !u.google_sub && !u.apple_sub)) return false;
    const econ = await getEconomy(id);
    const r = require('./companions').grantRegistrationBonus(econ);
    if (r.granted) await saveEconomy(id, r.state);
    return r.granted;
  });
}
async function addVeto(id, n) {
  n = Math.max(0, Math.round(Number(n) || 0));
  const u0 = await getUser(id);
  if (isGM(u0)) return 999;
  if (mode === 'pg') {
    const r = await pool.query(`UPDATE users SET veto_cards = LEAST(COALESCE(veto_cards,0) + $2, 30), updated_at=now() WHERE id=$1 RETURNING veto_cards`, [id, n]);
    return r.rows[0] ? r.rows[0].veto_cards : 0;
  }
  const u = mem.users.find(x => x.id === id);
  if (!u) return 0;
  u.veto_cards = Math.min((u.veto_cards == null ? 1 : u.veto_cards) + n, 30);
  saveJson();
  return u.veto_cards;
}
async function getVetoCards(id) {
  const u = await getUser(id); if (!u) return 0;
  if (isGM(u)) return 999;
  return u.veto_cards == null ? 1 : u.veto_cards;
}
// Set the stored veto-card count (used by backup restore). Clamped 0-30.
// A GM's stored value is meaningless at runtime (getVetoCards returns 999),
// so it is left untouched.
async function setVetoCards(id, n) {
  n = Math.max(0, Math.min(30, Math.round(Number(n) || 0)));
  const u0 = await getUser(id);
  if (!u0) return 0;
  if (isGM(u0)) return 999;
  if (mode === 'pg') {
    const r = await pool.query(`UPDATE users SET veto_cards=$2, updated_at=now() WHERE id=$1 RETURNING veto_cards`, [id, n]);
    return r.rows[0] ? r.rows[0].veto_cards : 0;
  }
  const u = mem.users.find(x => x.id === id);
  if (!u) return 0;
  u.veto_cards = n;
  saveJson();
  return u.veto_cards;
}
async function consumeVeto(id) {
  const u0 = await getUser(id);
  if (isGM(u0)) return 999; // unlimited inventory; game eligibility is enforced by the caller
  if (mode === 'pg') {
    const r = await pool.query('UPDATE users SET veto_cards = veto_cards - 1 WHERE id=$1 AND veto_cards > 0 RETURNING veto_cards', [id]);
    return r.rows.length ? r.rows[0].veto_cards : -1;
  }
  const u = mem.users.find(x => x.id === id); if (!u) return -1;
  const c = u.veto_cards == null ? 1 : u.veto_cards; if (c <= 0) return -1;
  u.veto_cards = c - 1; saveJson(); return u.veto_cards;
}
async function getUserByGoogle(sub) {
  if (mode === 'pg') return (await pool.query(`SELECT ${UCOLS} FROM users WHERE google_sub=$1`, [sub])).rows[0] || null;
  return mem.users.find(u => u.google_sub === sub) || null;
}
async function linkGoogle(id, sub, email) {
  if (mode === 'pg') await pool.query('UPDATE users SET google_sub=$2, email=COALESCE($3,email), updated_at=now() WHERE id=$1', [id, sub, email || null]);
  else { const u = mem.users.find(x => x.id === id); if (u) { u.google_sub = sub; if (email) u.email = email; } saveJson(); }
  return getUser(id);
}
// Sign in with Apple mirrors the Google pair above. Apple accounts are
// separate rows keyed by the Apple `sub`: they are never auto-merged with
// a Google or username account, and isGM() only ever matches a verified
// Google email (or GM_USER_ID), so an Apple sign-in can never grant GM
// even when the Apple email equals GM_EMAIL.
async function getUserByApple(sub) {
  if (mode === 'pg') return (await pool.query(`SELECT ${UCOLS} FROM users WHERE apple_sub=$1`, [sub])).rows[0] || null;
  return mem.users.find(u => u.apple_sub === sub) || null;
}
async function linkApple(id, sub, email) {
  if (mode === 'pg') await pool.query('UPDATE users SET apple_sub=$2, email=COALESCE($3,email), updated_at=now() WHERE id=$1', [id, sub, email || null]);
  else { const u = mem.users.find(x => x.id === id); if (u) { u.apple_sub = sub; if (email) u.email = email; } saveJson(); }
  return getUser(id);
}


// ---- live room snapshots (resume after tab close / server restart) ----
async function saveRoom(code, data) {
  if (mode === 'pg') await pool.query(`INSERT INTO rooms_state (code,data,updated_at) VALUES ($1,$2,now()) ON CONFLICT (code) DO UPDATE SET data=$2, updated_at=now()`, [code, JSON.stringify(data)]);
  else { mem.rooms[code] = data; saveJson(); }
}
async function deleteRoom(code) {
  if (mode === 'pg') await pool.query('DELETE FROM rooms_state WHERE code=$1', [code]);
  else { delete mem.rooms[code]; saveJson(); }
}
async function loadRooms() {
  if (mode === 'pg') { await pool.query(`DELETE FROM rooms_state WHERE updated_at < now() - interval '12 hours'`); return (await pool.query('SELECT data FROM rooms_state')).rows.map(r => r.data); }
  return Object.values(mem.rooms || {});
}
function flush() {
  if (mode !== 'json') return;
  clearTimeout(saveTimer);
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); const copy = { ...mem, users: mem.users.map(u => { const { photo, ...r } = u; return r; }) }; fs.writeFileSync(JSON_FILE, JSON.stringify(copy)); } catch (e) { console.error('flush', e.message); }
}

// ---- one-off cleanup of automated-test guests (strict key patterns that real clients never generate) ----
const TEST_KEY_SQL = `(guest_key ~ '^(sim|tf|lb|rs|smk|rvb|uibot|demo)[a-z0-9]+$' AND username IS NULL AND google_sub IS NULL)
  OR (guest_key ~ '^acct[a-z0-9]{8}xx$' AND username ~ '^u[a-z0-9]{6}$' AND google_sub IS NULL)`;
const TEST_KEY_RE = /^(sim|tf|lb|rs|smk|rvb|uibot|demo)[a-z0-9]+$/;
const ACCT_FIXTURE_KEY_RE = /^acct[a-z0-9]{8}xx$/;
const ACCT_FIXTURE_NAME_RE = /^u[a-z0-9]{6}$/;
// Same disposable guests purgeTestData removes. Registered or Google-linked rows stay.
function isRankFixture(u) {
  if (!u || u.google_sub) return false;
  const key = String(u.guest_key || '');
  if (!u.username && TEST_KEY_RE.test(key)) return true;
  if (ACCT_FIXTURE_KEY_RE.test(key) && ACCT_FIXTURE_NAME_RE.test(u.username || '')) return true;
  return false;
}
function cmpBoard(a, b) {
  const am = Number(a.mvp) || 0;
  const bm = Number(b.mvp) || 0;
  if (am !== bm) return bm - am;
  const cross = BigInt(b.won) * BigInt(a.played) - BigInt(a.won) * BigInt(b.played);
  if (cross !== 0n) return cross > 0n ? 1 : -1;
  if (a.played !== b.played) return b.played - a.played;
  if (a.won !== b.won) return b.won - a.won;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}
function boardPhoto(u) {
  if (u.avatar !== 'photo') return false;
  if (u.has_photo || u.photo) return true;
  return mode === 'json' && fs.existsSync(path.join(PHOTO_DIR, u.id + '.webp'));
}
function boardPet(u) {
  // The equipped pet for a leaderboard row, from the user's economy state.
  // Returns null when the player owns no pet (or the economy is missing).
  let econ = u && u.economy;
  if (typeof econ === 'string') { try { econ = JSON.parse(econ); } catch (e) { econ = null; } }
  if (!econ || !econ.equipped || !econ.pets || !econ.pets[econ.equipped]) return null;
  const row = econ.pets[econ.equipped];
  const stage = row.stage === 'growth' || row.stage === 'awaken' ? row.stage : 'young';
  return { petId: econ.equipped, stage };
}
function publicBoardRow(u, played, won, rank, mvp) {
  const pv = u.updated_at ? new Date(u.updated_at).getTime() : 0;
  return {
    rank,
    pubId: u.pub_id,
    name: u.name || '',
    avatar: u.avatar || 'fox',
    bg: u.bg || '#ffffff',
    pendant: (u.pendant && u.pendant !== 'lion') ? u.pendant : 'none',
    photoUrl: boardPhoto(u) ? `/api/avatar/${u.pub_id}?v=${pv}` : null,
    pet: boardPet(u),
    played,
    won,
    mvp: Math.max(0, Math.trunc(Number(mvp) || 0)),
  };
}
async function boardRows() {
  let rows = [];
  if (mode === 'pg') {
    const r = await pool.query(`
      SELECT u.id, u.pub_id, u.name, u.avatar, u.bg, u.pendant, u.guest_key, u.username, u.google_sub,
             u.updated_at, u.economy, (u.photo IS NOT NULL) AS has_photo, s.played, s.won, s.mvp
      FROM user_stats s
      JOIN users u ON u.id = s.user_id
      WHERE s.played > 0`);
    rows = r.rows.map(row => ({
      id: row.id, u: row, played: Number(row.played) || 0, won: Number(row.won) || 0, mvp: Number(row.mvp) || 0,
    }));
  } else {
    for (const [id, st] of Object.entries(mem.stats || {})) {
      const played = st && st.played || 0;
      if (played <= 0) continue;
      const u = mem.users.find(x => x.id === id);
      if (!u) continue;
      rows.push({ id, u, played: Number(played) || 0, won: Number(st.won) || 0, mvp: Number(st.mvp) || 0 });
    }
  }
  rows = rows.filter(row => row.played > 0 && row.u && !isRankFixture(row.u));
  rows.sort(cmpBoard);
  return rows;
}
async function boardStanding(user, rows) {
  const idx = rows.findIndex(r => r.id === user.id);
  if (idx >= 0) {
    const row = rows[idx];
    return publicBoardRow(row.u, row.played, row.won, idx + 1, row.mvp);
  }
  const st = await getStats(user.id);
  const played = Number(st.played) || 0;
  const won = Number(st.won) || 0;
  const mvp = Number(st.mvp) || 0;
  return publicBoardRow(user, played, won, null, mvp);
}
async function leaderboardView(limit = 100, viewer = null) {
  const cap = Math.min(100, Math.max(1, Number(limit) || 100));
  const rows = await boardRows();
  const players = rows.slice(0, cap).map((row, i) => publicBoardRow(row.u, row.played, row.won, i + 1, row.mvp));
  const me = viewer ? await boardStanding(viewer, rows) : null;
  return { players, me };
}
async function leaderboard(limit = 100) {
  return (await leaderboardView(limit, null)).players;
}
async function purgeTestData() {
  if (mode === 'pg') {
    const ids = (await pool.query(`SELECT id FROM users WHERE (${TEST_KEY_SQL}) AND email IS NULL AND google_sub IS NULL`)).rows.map(r => r.id).filter(id => id !== (process.env.GM_USER_ID || '').trim());
    if (!ids.length) return { users: 0, games: 0, rooms: 0 };
    const g = await pool.query(`DELETE FROM games WHERE pids <@ $1::text[]`, [ids]);
    let rooms = 0;
    for (const r of (await pool.query('SELECT code, data FROM rooms_state')).rows) {
      const pids = [...(r.data.members || []), ...(r.data.seats || []).filter(Boolean).map(s => s.pid)];
      if (pids.length && pids.every(x => ids.includes(x))) { await pool.query('DELETE FROM rooms_state WHERE code=$1', [r.code]); rooms++; }
    }
    const u = await pool.query(`DELETE FROM users WHERE id = ANY($1::text[])`, [ids]);
    return { users: u.rowCount, games: g.rowCount, rooms, roomCodes: [] };
  }
  const isTest = (u) => !u.google_sub && ((!u.username && TEST_KEY_RE.test(u.guest_key || '')) || (/^acct[a-z0-9]{8}xx$/.test(u.guest_key || '') && /^u[a-z0-9]{6}$/.test(u.username || '')));
  const ids = new Set(mem.users.filter(isTest).map(u => u.id));
  if (!ids.size) return { users: 0, games: 0, rooms: 0 };
  const g0 = mem.games.length; mem.games = mem.games.filter(g => !(g.pids || []).every(x => ids.has(x)));
  let rooms = 0; for (const [code, r] of Object.entries(mem.rooms || {})) { const pids = [...(r.members || []), ...(r.seats || []).filter(Boolean).map(s => s.pid)]; if (pids.length && pids.every(x => ids.has(x))) { delete mem.rooms[code]; rooms++; } }
  mem.users = mem.users.filter(u => !ids.has(u.id)); mem.sessions = mem.sessions.filter(s => !ids.has(s.user_id || s.userId)); for (const id of ids) delete mem.stats[id];
  saveJson(); return { users: ids.size, games: g0 - mem.games.length, rooms };
}
function parseBenefits(u) { return support.normalizeBenefits(u && u.support_benefits); }
function statsPlain(raw) {
  return { played: Number(raw && raw.played) || 0, won: Number(raw && raw.won) || 0, mvp: Number(raw && raw.mvp) || 0 };
}

// Roll once when a full supporter has no persisted set. Later loads return the same ids.
async function ensureSupportFrames(user) {
  if (!user) return user;
  if (support.framesState(user.support_frames) != null) return user;
  const owned = support.normalizeBenefits(user.support_benefits);
  if (!support.BENEFIT_IDS.every(id => owned.includes(id))) return user;
  const stats = await getStats(user.id);
  if (mode === 'pg') {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cur = await client.query(`SELECT support_benefits, support_frames FROM users WHERE id=$1 FOR UPDATE`, [user.id]);
      if (!cur.rows[0]) { await client.query('ROLLBACK'); return user; }
      const have = support.normalizeBenefits(cur.rows[0].support_benefits);
      const existing = support.framesState(cur.rows[0].support_frames);
      if (existing != null || !support.BENEFIT_IDS.every(id => have.includes(id))) {
        await client.query('COMMIT');
        user.support_frames = cur.rows[0].support_frames;
        return user;
      }
      const st = await client.query(`SELECT played, won, mvp FROM user_stats WHERE user_id=$1`, [user.id]);
      const frames = support.pickSupportFrames(statsPlain(st.rows[0] || stats));
      await client.query(`UPDATE users SET support_frames=$2::jsonb, updated_at=now() WHERE id=$1 AND support_frames IS NULL`, [user.id, JSON.stringify(frames)]);
      await client.query('COMMIT');
      user.support_frames = frames;
      return user;
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch (err) {}
      throw e;
    } finally { client.release(); }
  }
  const u = mem.users.find(x => x.id === user.id);
  if (!u) return user;
  if (support.framesState(u.support_frames) != null) { user.support_frames = u.support_frames; return user; }
  if (!support.BENEFIT_IDS.every(id => support.normalizeBenefits(u.support_benefits).includes(id))) return user;
  const frames = support.pickSupportFrames(statsPlain(mem.stats[user.id] || stats));
  if (support.framesState(u.support_frames) == null) {
    u.support_frames = frames;
    saveJson();
  }
  user.support_frames = u.support_frames;
  return user;
}

// One successful payment fills only the benefits this account does not already own.
// The same Stripe ref is a no-op for benefits. The frame set is chosen at most once.
// Card data is never stored.
async function grantSupport(userId, ref, eventId) {
  ref = String(ref || '');
  if (!ref || !userId) return { missing: true, added: [], owned: [], frames: null };
  if (mode === 'pg') {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cur = await client.query(`SELECT support_benefits, support_frames FROM users WHERE id=$1 FOR UPDATE`, [userId]);
      if (!cur.rows[0]) { await client.query('ROLLBACK'); return { missing: true, added: [], owned: [], frames: null }; }
      const owned = support.normalizeBenefits(cur.rows[0].support_benefits);
      const existing = support.framesState(cur.rows[0].support_frames);
      const st = await client.query(`SELECT played, won, mvp FROM user_stats WHERE user_id=$1`, [userId]);
      const ins = await client.query(
        `INSERT INTO support_payments (ref, user_id, event_id) VALUES ($1,$2,$3) ON CONFLICT (ref) DO NOTHING RETURNING ref`,
        [ref, userId, eventId || null]
      );
      const duplicate = !ins.rows.length;
      const merged = duplicate ? { owned, added: [] } : support.mergeBenefits(owned);
      const frames = existing == null ? support.pickSupportFrames(statsPlain(st.rows[0])) : existing;
      if (!duplicate || existing == null) {
        await client.query(`UPDATE users SET support_benefits=$2::jsonb, support_frames=$3::jsonb, updated_at=now() WHERE id=$1`, [userId, JSON.stringify(merged.owned), JSON.stringify(frames)]);
      }
      await client.query('COMMIT');
      return { duplicate, added: merged.added, owned: merged.owned, frames };
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch (err) {}
      throw e;
    } finally { client.release(); }
  }
  const u = mem.users.find(x => x.id === userId);
  if (!u) return { missing: true, added: [], owned: [], frames: null };
  mem.supportPayments = mem.supportPayments || [];
  const owned = support.normalizeBenefits(u.support_benefits);
  const existing = support.framesState(u.support_frames);
  const duplicate = mem.supportPayments.some(p => p.ref === ref);
  const merged = duplicate ? { owned, added: [] } : support.mergeBenefits(owned);
  const frames = existing == null ? support.pickSupportFrames(statsPlain(mem.stats[userId])) : existing;
  if (!duplicate || existing == null) {
    u.support_benefits = merged.owned;
    u.support_frames = frames;
    if (!duplicate) mem.supportPayments.push({ ref, user_id: userId, event_id: eventId || null, created_at: new Date().toISOString() });
    saveJson();
  }
  return { duplicate, added: merged.added, owned: merged.owned, frames };
}

async function findGMCandidates() {
  if (mode !== 'pg') return [];
  return (await pool.query(`SELECT id, username, name, email, google_sub IS NOT NULL AS google, created_at FROM users WHERE email ILIKE '%dickson%' OR username ILIKE '%dickson%' OR name ILIKE '%dickson%' OR email = $1 ORDER BY created_at LIMIT 10`, [(process.env.GM_EMAIL || GM_EMAIL_DEFAULT).toLowerCase()])).rows;
}

// ---- account deletion (App Store 5.1.1(v)) + reports / blocks (1.2) ----

// The stored game review may name the player ("3號 阿甲"). Replace the
// name with 已刪除玩家. A one-character name is only replaced in the
// "N號 X" pattern, so a single common character never corrupts review prose.
function scrubReviewNames(review, name, seat) {
  if (!review || !name) return review;
  const tag = seat ? (seat + '號 ' + name) : null;
  const walk = (v) => {
    if (typeof v === 'string') {
      let s = v;
      if (tag && s.includes(tag)) s = s.split(tag).join(seat + '號 已刪除玩家');
      if (name.length >= 2 && s.includes(name)) s = s.split(name).join('已刪除玩家');
      return s;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o = {};
      for (const k of Object.keys(v)) o[k] = walk(v[k]);
      return o;
    }
    return v;
  };
  return walk(review);
}

// Remove one account from a finished-game record, keeping the game's
// result and round history: the pid leaves pids, the aligned players
// entry (same index) leaves players, and any seat-id field pointing at
// the deleted player (mvp / runner-up / assassin / lady start / scores)
// is cleared. Rounds / quests / lady log keep their seat-id references:
// those are pseudonymous hashes with no name or pid attached, and they
// are what makes the win/loss and round record still readable.
function scrubGameForDelete(g, userId, pub) {
  const pids = Array.isArray(g.pids) ? g.pids : [];
  const idx = pids.indexOf(userId);
  if (idx < 0) return false;
  const players = Array.isArray(g.players) ? g.players.slice() : [];
  const gone = players[idx] || {};
  const seat = gone.seat || (idx + 1);
  const name = gone.name ? String(gone.name) : '';
  const nextPids = pids.slice();
  nextPids.splice(idx, 1);
  if (idx < players.length) players.splice(idx, 1);
  g.pids = nextPids;
  g.players = players;
  if (g.mvp === pub) g.mvp = null;
  if (g.runnerUp === pub) g.runnerUp = null;
  if (g.assassinTarget === pub) g.assassinTarget = null;
  if (g.assassinBy === pub) g.assassinBy = null;
  if (g.ladyStartId === pub) g.ladyStartId = null;
  if (Array.isArray(g.ladyUsed)) g.ladyUsed = g.ladyUsed.filter(x => x !== pub);
  if (g.scores && typeof g.scores === 'object') delete g.scores[pub];
  if (g.review) g.review = scrubReviewNames(g.review, name, seat);
  return true;
}

// Delete one account and everything that identifies it. The caller must
// have checked: the id is the authenticated user's own, the account is
// not the GM, and the user is not seated in a live room (the client
// leaves the room first; the server re-checks). Returns true when a row
// was deleted, false when the account did not exist.
// - user row, sessions and stats go (PG: ON DELETE CASCADE covers
//   sessions / stats; the json path filters them explicitly).
// - uploaded avatar photo goes with the row (PG BYTEA dies with it;
//   json deletes data/photos/<id>.webp).
// - finished games are scrubbed (see scrubGameForDelete), never deleted:
//   other players keep their history and the result stands.
// - reports filed BY the account are deleted; reports AGAINST it stay
//   for the GM but lose the target identity (name -> 已刪除帳號).
// - blocks in either direction are deleted.
// - support_payments rows stay: they are keyed by Stripe ref with no
//   name, email or other personal data, and are the duplicate-ref guard.
async function deleteAccount(id) {
  const u = await getUser(id);
  if (!u) return false;
  const pub = pubIdOf(id);
  if (mode === 'pg') {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const games = (await client.query(
        `SELECT gid, players, pids, mvp, runner_up, assassin_target, assassin_by, lady_start, lady_used, scores, review
         FROM games WHERE $1 = ANY(pids)`, [id])).rows;
      for (const row of games) {
        const g = rowToGame(row);
        if (!scrubGameForDelete(g, id, pub)) continue;
        await client.query(
          `UPDATE games SET players=$2::jsonb, pids=$3, mvp=$4, runner_up=$5, assassin_target=$6, assassin_by=$7,
           lady_start=$8, lady_used=$9::jsonb, scores=$10::jsonb, review=$11::jsonb WHERE gid=$1`,
          [g.gid, JSON.stringify(g.players), g.pids, g.mvp, g.runnerUp, g.assassinTarget, g.assassinBy,
           g.ladyStartId, JSON.stringify(g.ladyUsed || []), JSON.stringify(g.scores || null), JSON.stringify(g.review || null)]);
      }
      await client.query(`DELETE FROM reports WHERE reporter_id=$1`, [id]);
      await client.query(`UPDATE reports SET target_user_id=NULL, target_name='已刪除帳號' WHERE target_user_id=$1`, [id]);
      await client.query(`DELETE FROM blocks WHERE blocker_id=$1 OR blocked_user_id=$1`, [id]);
      const gone = await client.query(`DELETE FROM users WHERE id=$1`, [id]);
      await client.query('COMMIT');
      return gone.rowCount > 0;
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch (err) {}
      throw e;
    } finally { client.release(); }
  }
  for (const g of mem.games) scrubGameForDelete(g, id, pub);
  mem.reports = (mem.reports || []).filter(r => r.reporter_id !== id);
  for (const r of mem.reports || []) {
    if (r.target_user_id === id) { r.target_user_id = null; r.target_name = '已刪除帳號'; }
  }
  mem.blocks = (mem.blocks || []).filter(b => b.blocker_id !== id && b.blocked_user_id !== id);
  mem.sessions = mem.sessions.filter(s => s.user_id !== id);
  delete mem.stats[id];
  const before = mem.users.length;
  mem.users = mem.users.filter(x => x.id !== id);
  try { fs.unlinkSync(path.join(PHOTO_DIR, id + '.webp')); } catch (e) { /* no photo */ }
  saveJson();
  return mem.users.length < before;
}

// Resolve a public seat id back to a user (reports / blocks are filed
// against the pub id the client sees in the room). Scans the users
// table; the user base is small and reports are rare.
async function findUserByPub(pub) {
  if (!pub) return null;
  if (mode === 'pg') {
    const r = await pool.query(`SELECT id, name FROM users`);
    for (const row of r.rows) if (pubIdOf(row.id) === pub) return { id: row.id, name: row.name || '' };
    return null;
  }
  const u = mem.users.find(x => pubIdOf(x.id) === pub);
  return u ? { id: u.id, name: u.name || '' } : null;
}

const REPORT_REASONS = ['abuse', 'cheat', 'inappropriate', 'other'];
const REPORT_REASON_LABEL = { abuse: '辱罵／騷擾', cheat: '作弊', inappropriate: '不當內容', other: '其他' };
// File a report against a player (by public seat id). One reporter may
// report the same player once per 24 hours; reporting yourself is
// rejected. The target is resolved to a user id + name snapshot at
// filing time so the GM list stays readable even if the target later
// leaves the room. Returns the stored report.
async function createReport({ reporterId, targetPub, targetUserId, targetName, reason, note, room }) {
  if (!REPORT_REASONS.includes(reason)) throw new Error('舉報原因唔啱');
  const target = String(targetPub || '').trim();
  if (!target) throw new Error('舉報對象唔啱');
  if (target === pubIdOf(reporterId)) throw new Error('唔可以舉報自己');
  const cleanNote = String(note || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 100);
  const cleanRoom = String(room || '').trim().slice(0, 8);
  const since = Date.now() - 24 * 3600 * 1000;
  if (mode === 'pg') {
    const dup = await pool.query(
      `SELECT 1 FROM reports WHERE reporter_id=$1 AND target_pub=$2 AND created_at > now() - interval '24 hours' LIMIT 1`,
      [reporterId, target]);
    if (dup.rows.length) throw new Error('你今日已經舉報過呢位玩家');
    const r = await pool.query(
      `INSERT INTO reports (id, reporter_id, target_pub, target_user_id, target_name, reason, note, room)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [newId(), reporterId, target, targetUserId || null, targetName || '', reason, cleanNote, cleanRoom]);
    return reportRow(r.rows[0]);
  }
  mem.reports = mem.reports || [];
  if (mem.reports.some(r => r.reporter_id === reporterId && r.target_pub === target && new Date(r.created_at).getTime() > since)) {
    throw new Error('你今日已經舉報過呢位玩家');
  }
  const row = {
    id: newId(), reporter_id: reporterId, target_pub: target, target_user_id: targetUserId || null,
    target_name: targetName || '', reason, note: cleanNote, room: cleanRoom, status: 'open',
    created_at: new Date().toISOString(),
  };
  mem.reports.push(row);
  saveJson();
  return reportRow(row);
}
function reportRow(r) {
  if (!r) return null;
  return {
    id: r.id, targetPub: r.target_pub, targetUserId: r.target_user_id || null,
    targetName: r.target_name || '', reason: r.reason,
    reasonLabel: REPORT_REASON_LABEL[r.reason] || r.reason,
    note: r.note || '', room: r.room || '', status: r.status || 'open',
    createdAt: r.created_at || r.createdAt, reporterId: r.reporter_id || null,
  };
}
// GM view: every report, newest first, with the reporter's display name
// resolved (a reporter whose account is gone has no rows left, but the
// lookup still guards against a missing user).
async function listReports() {
  if (mode === 'pg') {
    const r = await pool.query(
      `SELECT r.*, u.name AS reporter_name FROM reports r LEFT JOIN users u ON u.id = r.reporter_id ORDER BY r.created_at DESC LIMIT 100`);
    return r.rows.map(row => ({ ...reportRow(row), reporterName: row.reporter_name || '已刪除帳號' }));
  }
  const rows = (mem.reports || []).slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at)).slice(0, 100);
  return rows.map(row => {
    const u = mem.users.find(x => x.id === row.reporter_id);
    return { ...reportRow(row), reporterName: u ? (u.name || '') : '已刪除帳號' };
  });
}
// GM marks a report handled or dismissed. There is deliberately no ban:
// the GM side only reads reports and marks them done.
async function setReportStatus(id, status) {
  if (status !== 'handled' && status !== 'dismissed') throw new Error('狀態唔啱');
  if (mode === 'pg') {
    const r = await pool.query(`UPDATE reports SET status=$2 WHERE id=$1 RETURNING *`, [id, status]);
    return r.rows[0] ? reportRow(r.rows[0]) : null;
  }
  const row = (mem.reports || []).find(x => x.id === id);
  if (!row) return null;
  row.status = status;
  saveJson();
  return reportRow(row);
}
// Block list for one account: the blocked player's public seat id plus
// the name snapshot taken when blocking (shown in settings to unblock).
async function getBlocks(userId) {
  if (mode === 'pg') {
    const r = await pool.query(
      `SELECT blocked_pub, blocked_user_id, blocked_name, created_at FROM blocks WHERE blocker_id=$1 ORDER BY created_at DESC`, [userId]);
    return r.rows.map(row => ({ pub: row.blocked_pub, userId: row.blocked_user_id || null, name: row.blocked_name || '', createdAt: row.created_at }));
  }
  return (mem.blocks || []).filter(b => b.blocker_id === userId)
    .map(b => ({ pub: b.blocked_pub, userId: b.blocked_user_id || null, name: b.blocked_name || '', createdAt: b.created_at }));
}
// Block a player: their pet bubbles, table:say lines and emotes are
// hidden from the blocker (client-side, keyed by the same public seat
// id). Stored server-side so it survives switching devices. Blocking
// yourself is rejected.
async function setBlock(userId, targetPub, targetUserId, targetName) {
  const target = String(targetPub || '').trim();
  if (!target) throw new Error('封鎖對象唔啱');
  if (target === pubIdOf(userId)) throw new Error('唔可以封鎖自己');
  const name = String(targetName || '').slice(0, 10);
  if (mode === 'pg') {
    await pool.query(
      `INSERT INTO blocks (blocker_id, blocked_pub, blocked_user_id, blocked_name) VALUES ($1,$2,$3,$4)
       ON CONFLICT (blocker_id, blocked_pub) DO NOTHING`,
      [userId, target, targetUserId || null, name]);
    return { pub: target, userId: targetUserId || null, name };
  }
  mem.blocks = mem.blocks || [];
  if (!mem.blocks.some(b => b.blocker_id === userId && b.blocked_pub === target)) {
    mem.blocks.push({ blocker_id: userId, blocked_pub: target, blocked_user_id: targetUserId || null, blocked_name: name, created_at: new Date().toISOString() });
    saveJson();
  }
  return { pub: target, userId: targetUserId || null, name };
}
async function removeBlock(userId, targetPub) {
  const target = String(targetPub || '').trim();
  if (mode === 'pg') {
    const r = await pool.query(`DELETE FROM blocks WHERE blocker_id=$1 AND blocked_pub=$2`, [userId, target]);
    return r.rowCount > 0;
  }
  const before = (mem.blocks || []).length;
  mem.blocks = (mem.blocks || []).filter(b => !(b.blocker_id === userId && b.blocked_pub === target));
  if (mem.blocks.length !== before) saveJson();
  return mem.blocks.length < before;
}
module.exports = {
  isGM, findGMCandidates, purgeTestData, flush, saveRoom, deleteRoom, loadRooms,
  init, mode: () => mode, pubUser, parseBenefits, grantSupport, ensureSupportFrames,
  getUser, getUserByUsername, getUserByGuestKey, getUserByPubId, getUserByToken,
  createGuest, updateUser, setPhoto, getPhoto,
  validUsername, validPassword, registerOrUpgrade, verifyLogin,
  createSession, deleteSession, saveGame, listHistory, listAllHistory, getGame, getStats, leaderboard, leaderboardView, cmpBoard,
  getVetoCards, consumeVeto, addVeto, setVetoCards, getEconomy, saveEconomy, withEconomy, grantRegistrationBonus, backfillRegistrationBonus, getUserByGoogle, linkGoogle, getUserByApple, linkApple,
  pubIdOf, deleteAccount, findUserByPub, createReport, listReports, setReportStatus, getBlocks, setBlock, removeBlock, REPORT_REASONS,
};
