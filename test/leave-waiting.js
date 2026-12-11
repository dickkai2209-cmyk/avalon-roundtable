// Waiting-room leave: a spectator and a host can leave from a room that has
// no game running, with no seat kept and no stored room left behind. The host
// leaving hands the room to the next seated player, and an empty room is
// dropped so a later join is rejected. Socket-level only (no Chrome).
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 3481;
const APP = 'http://127.0.0.1:' + PORT + '/';
const DATA = '/tmp/leave-waiting-' + Date.now();
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 5000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (fn()) return; await sleep(30); }
  throw new Error('timeout');
}
function bot(token, guestKey, name) {
  const s = io(APP, { transports: ['websocket'], forceNew: true, query: { diff: '1' } });
  const c = { s, st: null, name };
  s.on('state', st => {
    if (st && st.__d) {
      if (!c.st || c.st.code !== st.code) return s.emit('resync');
      const m = { ...c.st };
      for (const k in st) if (k !== '__d' && k !== '__r' && k !== '__g') m[k] = st[k];
      (st.__r || []).forEach(k => delete m[k]);
      if (st.__g) { const g = { ...(m.game || {}) }; for (const k in st.__g) if (k !== '__r') g[k] = st.__g[k]; (st.__g.__r || []).forEach(k => delete g[k]); m.game = g; }
      st = m;
    }
    c.st = st;
  });
  c.emit = (ev, d) => new Promise(r => s.emit(ev, d, r));
  c.act = (type, data) => c.emit('act', { type, data });
  c.hello = (extra) => c.emit('hello', { token, guestKey, name, ...(extra || {}) });
  c.ready = new Promise((res, rej) => s.on('connect', async () => {
    const h = await c.hello();
    if (!h || h.error) rej(new Error((h && h.error) || 'hello')); else res(h);
  }));
  return c;
}

(async () => {
  fs.mkdirSync(DATA, { recursive: true });
  process.env.DATA_DIR = DATA;
  process.env.DATABASE_URL = '';
  delete require.cache[require.resolve('../db')];
  const db = require('../db');
  await db.init();
  const hostU = await db.createGuest({ guestKey: 'leave-host-key-01', name: '房主', avatar: 'fox' });
  const p2 = await db.createGuest({ guestKey: 'leave-seat-key-02', name: '乙', avatar: 'panda' });
  const watchU = await db.createGuest({ guestKey: 'leave-watch-key-03', name: '觀眾', avatar: 'otter' });
  const lateU = await db.createGuest({ guestKey: 'leave-late-key-04', name: '路人', avatar: 'shiba' });
  const tokens = {};
  for (const u of [hostU, p2, watchU, lateU]) tokens[u.id] = await db.createSession(u.id);
  db.flush();

  const srv = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0', GM_EMAIL: '', GM_USER_ID: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const stop = () => { try { srv.kill('SIGKILL'); } catch {} };
  process.on('exit', stop);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('server')), 8000);
    srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
  });

  const host = bot(tokens[hostU.id], hostU.guest_key, '房主');
  const b2 = bot(tokens[p2.id], p2.guest_key, '乙');
  const watcher = bot(tokens[watchU.id], watchU.guest_key, '觀眾');
  const late = bot(tokens[lateU.id], lateU.guest_key, '路人');
  await Promise.all([host, b2, watcher, late].map(b => b.ready));

  try {
    const made = await host.emit('create', {});
    await until(() => host.st && host.st.code === made.room);
    const code = made.room;
    assert((await host.act('capacity', { n: 5 })).ok, 'host sets 5 seats');
    await b2.emit('join', { code });
    assert((await b2.act('sit', { seat: 2 })).ok, 'second player sits');
    const wj = await watcher.emit('join', { code });
    assert(wj && wj.spectating, 'watcher joins as a spectator');
    await until(() => host.st && (host.st.spectators || []).some(s => s.id === watcher.st.meId));
    assert(!host.st.game, 'the room is still waiting (no game)');

    // A spectator leaves the waiting room: ack is plain ok, no seat kept.
    const lr = await watcher.emit('leave');
    assert(lr && lr.ok === true && !lr.stillSeated, 'spectator leave acks ok without keeping a seat');
    await until(() => host.st && !(host.st.spectators || []).some(s => s.id === watcher.st.meId));
    assert(!(host.st.spectators || []).some(s => s.id === watcher.st.meId), 'the watcher is gone from the spectator list');
    // Re-hello must not re-attach: the stored room is gone server-side.
    const h2 = await watcher.hello();
    assert(h2 && h2.room === null && h2.spectating === false, 're-hello after leaving returns no room');

    // The host leaves the waiting room: the room passes to the next seated
    // player, and the room itself stays open for them.
    const hl = await host.emit('leave');
    assert(hl && hl.ok === true && !hl.stillSeated, 'host leave acks ok');
    await until(() => b2.st && b2.st.isHost && b2.st.hostId === b2.st.meId);
    assert(b2.st.code === code && b2.st.mySeat === 2, 'the seated player is now host and still in the room');

    // The last player leaves: the empty room is dropped, so joining it fails.
    const bl = await b2.emit('leave');
    assert(bl && bl.ok === true, 'last player leave acks ok');
    await sleep(120);
    const rej = await late.emit('join', { code });
    assert(rej && rej.error && rej.error.includes('找不到房間'), 'the dropped room rejects a later join (' + (rej.error || '') + ')');

    console.log('LEAVE WAITING TESTS PASSED');
  } finally {
    stop();
    [host, b2, watcher, late].forEach(b => { try { b && b.s.close(); } catch {} });
  }
})().catch(e => { console.error(e); process.exit(1); });
