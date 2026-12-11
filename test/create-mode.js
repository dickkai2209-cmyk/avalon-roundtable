'use strict';
// Create-room mode: 面殺 creates a room with mic off, 網殺 with mic on.
// Also static-wires the resume-card 取消房間 button (host + waiting only).
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 42300 + (process.pid % 500);
const ROOT = path.join(__dirname, '..');
const DATA = '/tmp/av-createmode-' + process.pid;
const URL = 'http://127.0.0.1:' + PORT;
fs.mkdirSync(DATA, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const kids = [];
const track = (p) => { kids.push(p); return p; };
function killAll() { for (const p of kids) { if (!p || !p.pid) continue; try { process.kill(-p.pid, 'SIGKILL'); } catch (e) { try { p.kill('SIGKILL'); } catch (e2) {} } } }
process.on('exit', killAll);

function client(name) {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  const c = { s, st: null, name };
  s.on('state', st => { c.st = st; });
  c.emit = (ev, d) => new Promise(r => s.emit(ev, d, r));
  c.ready = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('connect ' + name)), 8000);
    s.on('connect', () => { clearTimeout(t); res(); });
  });
  return c;
}
async function until(fn, ms = 5000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await fn()) return; await sleep(30); }
  throw new Error('timeout');
}
async function guest(name) {
  const guestKey = 'cm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const j = await fetch(URL + '/api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey, profile: { name, avatar: 'fox', bg: '#fff', fx: 'none', pendant: 'none' } }) }).then(r => r.json());
  return { ...j, guestKey };
}

(async () => {
  // ---- static wiring (no browser needed) ----
  const app = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
  assert(app.includes('function askCreateMode()'), 'askCreateMode exists');
  assert(app.includes('面殺') && app.includes('網殺'), 'create modal offers 面殺 and 網殺');
  assert(app.includes("emit('create', { mic: !!mic })"), 'createRoom passes the mic flag');
  assert(app.includes("case 'create': return ensureName(askCreateMode);"), 'create goes through the mode picker after the name check');
  assert(app.includes('data-a="cancelroom"') && app.includes('取消房間'), 'resume card has a 取消房間 button');
  assert(app.includes('liveS && liveS.isHost && !playing'), 'cancel button only renders for a waiting host');
  assert(app.includes("case 'cancelroom': return openDissolveConfirm();"), 'cancel button reuses openDissolveConfirm');
  assert(app.includes('大家坐埋一齊，面對面講嘢') && app.includes('大家各自上網，自動開麥克風講嘢'), 'mode explanations are present');

  // ---- live socket: create honours the mic flag ----
  const srv = track(spawn(process.execPath, ['server.js'], {
    cwd: ROOT, detached: true,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0', KEEPALIVE: '0', GM_EMAIL: '', GM_USER_ID: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  }));
  let log = '';
  srv.stdout.on('data', d => { log += d; });
  srv.stderr.on('data', d => { log += d; });
  const boot = Date.now();
  while (!/on :/.test(log)) { if (Date.now() - boot > 8000) throw new Error('server ' + log.slice(-400)); await sleep(40); }

  const g1 = await guest('阿明');
  const g2 = await guest('小美');
  const g3 = await guest('阿強');
  const a = client('阿明'), b = client('小美'), c = client('阿強');
  await Promise.all([a.ready, b.ready, c.ready]);
  await a.emit('hello', { guestKey: g1.guestKey, name: '阿明' });
  await b.emit('hello', { guestKey: g2.guestKey, name: '小美' });
  await c.emit('hello', { guestKey: g3.guestKey, name: '阿強' });

  // 網殺： mic on.
  const r1 = await a.emit('create', { mic: true });
  assert(r1 && r1.room, '網殺 creates a room');
  await until(() => a.st && a.st.code === r1.room);
  assert(a.st.settings && a.st.settings.mic === true, '網殺 room has mic on');

  // 面殺： mic off.
  const r2 = await b.emit('create', { mic: false });
  assert(r2 && r2.room, '面殺 creates a room');
  await until(() => b.st && b.st.code === r2.room);
  assert(b.st.settings && b.st.settings.mic === false, '面殺 room has mic off');

  // No payload (older client): default mic off.
  const r3 = await c.emit('create', {});
  assert(r3 && r3.room, 'create with no mic flag still creates a room');
  await until(() => c.st && c.st.code === r3.room);
  assert(c.st.settings && c.st.settings.mic === false, 'create with no mic flag defaults mic off');

  // After create/join, the client must go straight into the room view.
  // The server defers the state push (broadcast uses setImmediate), so
  // the ack arrives before S is set; the client records waitingRoom so
  // the render guard does not kick the user back to home (resume card).
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert(appSrc.includes("if (r.room) { clearHeld(); waitingRoom = r.room; saveHeld(); go('room'); }"), 'createRoom records waitingRoom before entering the room');
  assert(appSrc.includes("if (r.room) { closeModal(); waitingRoom = r.room; go('room');"), 'joinRoom records waitingRoom before entering the room');

  // iPad / tablet adaptation: wider main column and bigger round table
  // with larger seats and avatars at 768px+, and a further step at 1024px.
  const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  assert(cssSrc.includes('@media (min-width: 768px)'), 'tablet breakpoint exists');
  assert(cssSrc.includes('main{max-width:720px'), 'tablet widens the main column');
  assert(cssSrc.includes('.rt{max-width:560px}'), 'tablet enlarges the round table');
  assert(cssSrc.includes('@media (min-width: 1024px)'), 'large-tablet breakpoint exists');
  assert(cssSrc.includes('.rt{max-width:640px}'), 'large tablet enlarges the round table further');
  assert(appSrc.includes("vw >= 1600"), 'avatar size is responsive to desktop width');
  assert(appSrc.includes("vw >= 1280"), 'avatar size is responsive to desktop width');
  assert(appSrc.includes("vw >= 768"), 'avatar size is responsive to tablet width');
  assert(appSrc.includes("lastWideBand"), 'rotation across breakpoints re-renders');
  // Desktop layout: 1280px+ widens the main column and enlarges the table again.
  assert(cssSrc.includes('@media (min-width: 1280px)'), 'desktop breakpoint exists');
  assert(cssSrc.includes('main{max-width:1080px'), 'desktop widens the main column');
  assert(cssSrc.includes('.rt{max-width:720px}'), 'desktop enlarges the round table');
  assert(cssSrc.includes('@media (min-width: 1600px)'), 'large-desktop breakpoint exists');
  assert(cssSrc.includes('.rt{max-width:760px}'), 'large desktop enlarges the round table further');

  console.log('create-mode tests passed');
  killAll();
  process.exit(0);
})().catch(e => { console.error(e); killAll(); process.exit(1); });
