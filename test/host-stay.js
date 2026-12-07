// A dropped host socket must not hand the room to someone else.
// Explicit 轉讓, GM 搶房主, leave, stand, release, and abandon still do.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');

const OLD_DEFAULT_MS = 90000;
const PAST_DEFAULT_MS = OLD_DEFAULT_MS + 3000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
async function until(f, ms, label) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await f()) return; await sleep(30); }
  throw new Error((typeof label === 'function' ? label() : label) || 'timeout');
}

function client(url) {
  const s = io(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  const c = { s, st: null };
  s.on('state', (st) => { c.st = st; });
  c.emit = (e, d) => new Promise((r) => s.emit(e, d, r));
  c.act = (t, d) => c.emit('act', { type: t, data: d });
  return c;
}
async function connect(url, hello) {
  const c = client(url);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('connect')), 8000);
    c.s.on('connect', () => { clearTimeout(t); res(); });
  });
  c.hello = await c.emit('hello', hello);
  if (!c.hello || c.hello.error) throw new Error('hello ' + JSON.stringify(c.hello));
  if (c.hello.room) await until(() => c.st && c.st.code === c.hello.room, 8000, 'hello state');
  return c;
}
function boot(port, data, extra) {
  if (!extra || !extra.keepData) {
    fs.rmSync(data, { recursive: true, force: true });
    fs.mkdirSync(data, { recursive: true });
  }
  const env = {
    ...process.env,
    PORT: String(port),
    DATA_DIR: data,
    DATABASE_URL: '',
    PURGE_TEST_DATA: '0',
    GM_EMAIL: '',
    GM_USER_ID: (extra && extra.gmId) || '',
    KEEPALIVE: '0',
  };
  delete env.HOST_AWAY_MS;
  if (extra && extra.hostAway != null) env.HOST_AWAY_MS = String(extra.hostAway);
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  srv.stdout.on('data', (d) => { log += d; });
  srv.stderr.on('data', (d) => { log += d; });
  const ready = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('server did not start\n' + log.slice(-500))), 8000);
    srv.stdout.on('data', (d) => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
    srv.on('exit', (code) => { clearTimeout(t); rej(new Error('server exited ' + code + '\n' + log.slice(-500))); });
  });
  const stop = () => { try { srv.kill('SIGKILL'); } catch (e) {} };
  return { srv, ready, stop, url: 'http://127.0.0.1:' + port };
}
async function held(watcher, hostId, ms, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const now = watcher.st && watcher.st.hostId;
    if (now !== hostId) throw new Error(label + ': host moved after ' + (Date.now() - t0) + 'ms to ' + now);
    await sleep(100);
  }
  assert(Date.now() - t0 >= ms && watcher.st.hostId === hostId, label);
}
async function openRoom(host, others, n) {
  const made = await host.emit('create');
  if (!made || !made.room) throw new Error('create ' + JSON.stringify(made));
  const code = made.room;
  await until(() => host.st && host.st.code === code && host.st.isHost, 8000, 'host entered ' + code);
  if (n) assert((await host.act('capacity', { n })).ok, 'capacity ' + n);
  for (let i = 0; i < others.length; i++) {
    const joined = await others[i].emit('join', { code });
    if (!joined || joined.error) throw new Error('join ' + JSON.stringify(joined));
    assert((await others[i].act('sit', { seat: i + 2 })).ok, 'sit ' + (i + 2));
  }
  await until(() => host.st && host.st.seated === others.length + 1, 8000, () => 'seats filled, saw ' + (host.st && host.st.seated));
  return code;
}

async function knobIgnored() {
  const port = 36580 + (process.pid % 80);
  const srv = boot(port, '/tmp/av-host-stay-knob-' + process.pid, { hostAway: 250 });
  await srv.ready;
  const url = srv.url;
  const players = [];
  try {
    for (let i = 0; i < 2; i++) players.push(await connect(url, { guestKey: 'hoststay-knob-' + i, name: i ? '乙' : '房主' }));
    const code = await openRoom(players[0], [players[1]]);
    const hostId = players[0].st.meId;
    players[0].s.disconnect();
    await held(players[1], hostId, 1500, 'HOST_AWAY_MS=250 does not transfer the host in ' + code);
    assert(players[1].st.seats.some((s) => s && s.id === hostId && s.isHost), 'the away player is still the host seat');
  } finally {
    players.forEach((p) => { try { p.s.close(); } catch (e) {} });
    srv.stop();
  }
}

async function explicitAndLongDisconnect() {
  const port = 36680 + (process.pid % 80);
  const data = '/tmp/av-host-stay-' + process.pid;
  fs.rmSync(data, { recursive: true, force: true });
  fs.mkdirSync(data, { recursive: true });
  process.env.DATA_DIR = data;
  process.env.DATABASE_URL = '';
  delete require.cache[require.resolve('../db')];
  const db = require('../db');
  await db.init();
  const people = [];
  for (let i = 0; i < 16; i++) people.push(await db.createGuest({ guestKey: 'hoststay-p-' + i, name: 'P' + i, avatar: 'fox' }));
  const gmU = await db.createGuest({ guestKey: 'hoststay-gm', name: '阿廣', avatar: 'lion' });
  const tokens = {};
  for (const u of people.concat(gmU)) tokens[u.id] = await db.createSession(u.id);
  db.flush();
  const srv = boot(port, data, { gmId: gmU.id, keepData: true });
  await srv.ready;
  const url = srv.url;
  const hello = (u, name) => ({ token: tokens[u.id], guestKey: u.guest_key, name: name || u.name });
  const live = [];
  const track = (c) => { live.push(c); return c; };
  try {
    let n = 0;
    const take = async (k, names) => {
      const out = [];
      for (let i = 0; i < k; i++) out.push(track(await connect(url, hello(people[n + i], (names && names[i]) || people[n + i].name))));
      n += k;
      return out;
    };

    const [host, a, b] = await take(3, ['房主', '甲', '乙']);
    await openRoom(host, [a, b]);
    const moved = await host.act('transfer', { id: a.st.meId });
    assert(moved.ok && !moved.error, 'explicit transfer');
    await until(() => a.st.isHost && !host.st.isHost && b.st.hostId === a.st.meId, 8000, 'transfer reached everyone');
    assert((await a.act('transfer', { id: host.st.meId })).ok, 'transfer back');
    await until(() => host.st.isHost && !a.st.isHost, 8000, 'host returned');
    const beforeLeave = host.st.meId;
    assert((await host.emit('leave')).ok, 'host leaves the room');
    await until(() => a.st.hostId !== beforeLeave && a.st.isHost, 8000, 'leave hands the room to the next seated player');
    assert(a.st.seats.some((s) => s && s.id === a.st.hostId && !s.empty), 'the new host is seated');

    const [h2, c] = await take(2, ['房主二', '丙']);
    const gm = track(await connect(url, hello(gmU, '阿廣')));
    const seizeCode = await openRoom(h2, [c]);
    const spec = await gm.emit('join', { code: seizeCode });
    assert(spec && spec.spectating, 'GM joins without a seat');
    const seized = await gm.act('seize', {});
    assert(seized.ok && !seized.error, 'GM seizes host');
    await until(() => gm.st.isHost && !h2.st.isHost && c.st.hostId === gm.st.meId, 8000, 'seize moved the host');
    assert(gm.st.mySeat == null && h2.st.mySeat === 1, 'seize does not move seats');

    const [h3, d] = await take(2, ['房主三', '丁']);
    await openRoom(h3, [d]);
    assert((await h3.act('stand')).ok, 'host stands');
    await until(() => d.st.isHost && h3.st.mySeat == null && !h3.st.isHost, 8000, 'standing up hands the room to the next player');

    const [h4, e] = await take(2, ['房主四', '戊']);
    await openRoom(h4, [e]);
    assert((await h4.act('release', { id: h4.st.meId })).ok, 'host releases their own seat');
    await until(() => e.st.isHost && h4.st.mySeat == null, 8000, 'releasing the host seat hands the room over');

    const five = await take(5, ['房主五', '己', '庚', '辛', '壬']);
    const game = await openRoom(five[0], five.slice(1), 5);
    assert((await five[0].act('start')).ok, 'game started');
    await until(() => five.every((p) => p.st && p.st.game && p.st.game.me), 8000, 'roles dealt');
    const kept = five[0].st.meId;
    const role = five[0].st.game.me.role;
    const seat = five[0].st.mySeat;
    const dropped = await five[0].emit('leave');
    assert(dropped.stillSeated === true && dropped.room === game, 'mid-game leave keeps the seat');
    await sleep(400);
    assert(five[1].st.hostId === kept && five[1].st.game.seats.some((s) => s.id === kept), 'a reserved seat does not transfer the host');
    five[0].st = null;
    const backGame = track(await connect(url, hello(people[n - 5], '房主五')));
    assert(backGame.hello.room === game && backGame.hello.seated === true, 'rejoin restores the reserved seat');
    await until(() => backGame.st && backGame.st.isHost && backGame.st.mySeat === seat && backGame.st.game && backGame.st.game.me && backGame.st.game.me.role === role, 8000, 'returning host is still host with the same role');
    const abandoned = await backGame.emit('leave', { abandon: true });
    assert(abandoned.abandoned === true, 'abandon gives up the seat');
    await until(() => five[1].st.isHost && five[1].st.hostId !== kept, 8000, 'abandoning the host seat hands the room over');

    const [away, watch] = await take(2, ['離線房主', '觀眾']);
    const code = await openRoom(away, [watch]);
    const hostId = away.st.meId;
    const awaySeat = away.st.mySeat;
    const awayUser = people[n - 2];
    away.s.disconnect();
    console.log('waiting', PAST_DEFAULT_MS, 'ms past the old', OLD_DEFAULT_MS, 'ms host-away default');
    await held(watch, hostId, PAST_DEFAULT_MS, 'disconnect longer than 90s leaves hostPid unchanged in ' + code);
    const seatRow = watch.st.seats.find((s) => s && s.id === hostId);
    assert(seatRow && seatRow.isHost && seatRow.seat === awaySeat, 'the disconnected host still occupies their seat');
    const back = track(await connect(url, hello(awayUser, '離線房主')));
    assert(back.hello.room === code && back.hello.seated === true && back.hello.spectating === false, 'reconnect keeps the seat');
    await until(() => back.st && back.st.isHost && back.st.hostId === hostId && back.st.mySeat === awaySeat && watch.st.hostId === hostId, 8000, 'the returning player is still the host');
    assert(back.st.isHost && back.st.hostId === hostId && back.st.mySeat === awaySeat && watch.st.hostId === hostId, 'the returning player is still the host');
  } finally {
    live.forEach((p) => { try { p.s.close(); } catch (e) {} });
    srv.stop();
    fs.rmSync(data, { recursive: true, force: true });
  }
}

(async () => {
  await knobIgnored();
  await explicitAndLongDisconnect();
  console.log('HOST STAY TESTS PASSED');
})().catch((e) => { console.error('FAILED', e); process.exit(1); });
