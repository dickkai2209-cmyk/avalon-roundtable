// After a quest result is published, the crown steps one seat clockwise,
// including while 牧師 or 湖中仙女 still has to answer. A rejection uses that
// same step. The lady wreath starts on the first leader's right and never
// picks the leader. 再來一局 draws a new opener.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');

const OUT = process.env.OUT || '/opt/cursor/artifacts';
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const nextSeat = (seat, n) => (seat % n) + 1;
const rightSeat = (seat, n) => (seat === 1 ? n : seat - 1);
function get(url) {
  return new Promise((resolve, reject) => http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }).on('error', reject));
}
function leaderSeat(st) {
  const g = st.game;
  const s = g.seats.find(x => x.id === g.leaderId);
  if (!s) throw new Error('missing leader');
  return s.seat;
}
function ladySeatOf(st) {
  const g = st.game;
  if (!g.ladyId) return null;
  const s = g.seats.find(x => x.id === g.ladyId);
  return s ? s.seat : null;
}
function bot(url, key, name) {
  const s = io(url, { transports: ['websocket'], forceNew: true, query: { diff: '1' } });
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
  c.ready = new Promise((res, rej) => s.on('connect', async () => {
    const h = await c.emit('hello', { guestKey: key, name });
    if (!h || h.error) rej(new Error(h && h.error || 'hello')); else res(h);
  }));
  return c;
}
function startServer(port, extra) {
  const data = '/tmp/leader-pass-' + port + '-' + Date.now();
  fs.mkdirSync(data, { recursive: true });
  const env = {
    ...process.env, PORT: String(port), DATA_DIR: data, DATABASE_URL: '', PURGE_TEST_DATA: '0',
    GM_EMAIL: '', GM_USER_ID: '', KEEPALIVE: '0', ...extra,
  };
  if (!extra || !Object.prototype.hasOwnProperty.call(extra, 'FORCE_LEADER')) {
    delete env.FORCE_LEADER;
    delete env.FORCE_LEADER_TEST;
  }
  const srv = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'inherit'] });
  const ready = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('server ' + port)), 8000);
    srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
  });
  return { srv, ready, stop: () => { try { srv.kill('SIGKILL'); } catch (e) {} } };
}

async function guests(url, n, prefix) {
  const names = ['狐狸', '小鴨', '熊貓', '松鼠', '刺蝟', '兔子', '水獺', '倉鼠', '小熊', '企鵝'];
  const avatars = ['fox', 'duck', 'panda', 'squirrel', 'hedgehog', 'bunny', 'otter', 'hamster', 'bear', 'penguin'];
  const people = [];
  for (let i = 0; i < n; i++) {
    const guestKey = prefix + i + Date.now().toString(36);
    const j = await fetch(url + 'api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey, profile: { name: names[i], avatar: avatars[i], bg: '#ffffff', fx: 'none', pendant: 'none' } }) }).then(r => r.json());
    people.push({ ...j, guestKey, name: names[i], avatar: avatars[i] });
  }
  return people;
}

async function seatRoom(url, people, n, settings) {
  const bots = people.map(p => bot(url, p.guestKey, p.name));
  await Promise.all(bots.map(b => b.ready));
  const host = bots[0];
  const made = await host.emit('create', {});
  for (let i = 0; i < 40 && !(host.st && host.st.code); i++) await sleep(40);
  const code = made.room || host.st.code;
  assert((await host.act('capacity', { n })).ok, 'capacity ' + n);
  if (settings) assert((await host.act('settings', settings)).ok, 'settings ' + JSON.stringify(settings));
  for (let i = 1; i < n; i++) {
    await bots[i].emit('join', { code });
    assert((await bots[i].act('sit', { seat: i + 1 })).ok, 'sit ' + (i + 1));
  }
  for (let i = 0; i < 40 && host.st.seated !== n; i++) await sleep(40);
  assert(host.st.seated === n, 'table filled ' + host.st.seated);
  async function until(pred, label) {
    for (let i = 0; i < 100; i++) { if (pred()) return; await sleep(40); }
    const g = host.st && host.st.game;
    throw new Error('timeout ' + label + ' ' + (g ? g.phase + ' r' + g.round : 'no-game'));
  }
  return { bots, host, code, until };
}

async function proposeVote(room, approve) {
  const g = room.host.st.game;
  const leader = room.bots.find(b => b.st.meId === g.leaderId);
  const team = g.seats.slice(0, g.teamSizes[g.round]).map(s => s.id);
  assert((await leader.act('propose', { team })).ok, 'propose');
  await room.until(() => room.host.st.game.phase === 'vote', 'vote');
  for (const b of room.bots) {
    const r = await b.act('vote', { approve });
    assert(r.ok || (r.error && /已經/.test(r.error)), 'vote ' + JSON.stringify(r));
  }
}
async function succeedQuest(room) {
  await proposeVote(room, true);
  await room.until(() => room.host.st.game.phase === 'quest', 'quest');
  const team = room.host.st.game.team;
  for (const b of room.bots) {
    if (!team.includes(b.st.meId)) continue;
    assert((await b.act('quest', { success: true })).ok, 'quest card');
  }
  await room.until(() => room.host.st.game.phase !== 'quest', 'after quest');
}

async function randomOpeners() {
  const port = 3488;
  const server = startServer(port, {});
  const stops = [server.stop];
  try {
    await server.ready;
    const url = 'http://127.0.0.1:' + port + '/';
    const people = await guests(url, 5, 'lpR');
    const room = await seatRoom(url, people, 5, { lady: true, excalibur: false, lancelot: false, mic: false });
    const seats = [];
    async function begin(tag) {
      const before = room.host.st.game && room.host.st.game.gid;
      assert((await room.host.act('start')).ok, tag + ' start');
      await room.until(() => room.host.st.game && room.host.st.game.phase === 'team' && room.host.st.game.gid !== before, tag + ' team');
      const seat = leaderSeat(room.host.st);
      const lady = ladySeatOf(room.host.st);
      assert(lady === rightSeat(seat, 5), tag + ' lady is the right-hand seat (' + lady + ' vs leader ' + seat + ')');
      assert(room.host.st.game.leaderId !== room.host.st.game.ladyId, tag + ' lady holder is not the leader');
      seats.push(seat);
      return seat;
    }
    async function rematch() {
      assert((await room.host.act('endearly')).ok, 'end');
      await room.until(() => room.host.st.game && room.host.st.game.phase === 'end', 'end');
      assert((await room.host.act('lobby')).ok, '再來一局');
      await room.until(() => !room.host.st.game && room.host.st.seated === 5, 'lobby');
    }
    const first = await begin('opener');
    const before = leaderSeat(room.host.st);
    await proposeVote(room, false);
    await room.until(() => room.host.st.game.phase === 'team' && leaderSeat(room.host.st) !== before, 'reject');
    const rotated = leaderSeat(room.host.st);
    assert(rotated === nextSeat(first, 5), 'rejection passes clockwise (' + first + ' -> ' + rotated + ')');
    assert(room.host.st.game.round === 0, 'rejection stays on the same quest');
    assert(ladySeatOf(room.host.st) === rightSeat(first, 5), 'rejection does not move the lady wreath');
    await rematch();
    for (let k = 1; k < 8; k++) {
      await begin('rematch ' + k);
      if (k < 7) await rematch();
    }
    console.log('opening seats', seats.join(','));
    assert(new Set(seats).size >= 3, 'openers and 再來一局 are not stuck on one seat (' + [...new Set(seats)].join(',') + ')');
    room.bots.forEach(b => b.s.close());
  } finally {
    stops.forEach(fn => fn());
  }
}

async function forcedPass() {
  const port = 3489;
  const server = startServer(port, { FORCE_LEADER_TEST: '1', FORCE_LEADER: '2' });
  let chrome;
  const stop = () => { try { chrome && chrome.kill('SIGKILL'); } catch (e) {} server.stop(); };
  process.on('exit', stop);
  try {
    await server.ready;
    const url = 'http://127.0.0.1:' + port + '/';

    const pastorPeople = await guests(url, 10, 'lpP');
    const pastor = await seatRoom(url, pastorPeople, 10, { board: 'pastor', lady: false, excalibur: false, mic: false });
    assert((await pastor.host.act('start')).ok, 'pastor start');
    await pastor.until(() => pastor.host.st.game && pastor.host.st.game.phase === 'team', 'pastor team');
    assert(leaderSeat(pastor.host.st) === 3, 'forced opener is seat 3');
    assert(ladySeatOf(pastor.host.st) == null, 'lady off does not place a wreath');
    const pastorFirst = pastor.host.st.game.leaderId;
    await succeedQuest(pastor);
    await pastor.until(() => pastor.host.st.game.phase === 'pastor', 'pastor phase');
    assert(pastor.host.st.game.round === 0, 'pastor check is still on quest 1');
    assert(leaderSeat(pastor.host.st) === 4, 'crown has already moved to seat 4 while pastor is open (' + leaderSeat(pastor.host.st) + ')');
    assert(pastor.host.st.lastEvent && pastor.host.st.lastEvent.type === 'quest', 'the quest result is the live announcement');
    const holder = pastor.bots.find(b => b.st.game.me && b.st.game.me.role === 'pastor');
    const check = holder.st.game.me.pastorCheck;
    assert(check && check.targetId === pastorFirst && check.targetId !== pastor.host.st.game.leaderId, 'pastor checks the recorded first leader, not whoever wears the crown');
    assert(pastor.bots.filter(b => b !== holder).every(b => !(b.st.game.me && b.st.game.me.pastorCheck)), 'other players do not receive the pastor result');
    assert((await holder.act('pastorack')).ok, 'pastor continues');
    await pastor.until(() => pastor.host.st.game.phase === 'team' && pastor.host.st.game.round === 1, 'quest 2 team');
    assert(leaderSeat(pastor.host.st) === 4, 'acknowledging pastor does not step the crown again');
    pastor.bots.forEach(b => b.s.close());

    const people = await guests(url, 5, 'lpV');
    const watchKey = 'lpW' + Date.now().toString(36);
    const watcher = await fetch(url + 'api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey: watchKey, profile: { name: '觀眾', avatar: 'cat', bg: '#ffffff', fx: 'none', pendant: 'none' } }) }).then(r => r.json());
    const room = await seatRoom(url, people, 5, { lady: true, excalibur: false, lancelot: false, mic: false });
    const spec = bot(url, watchKey, '觀眾');
    await spec.ready;
    await spec.emit('join', { code: room.code });
    for (let i = 0; i < 40 && !(spec.st && spec.st.spectating); i++) await sleep(40);
    assert(spec.st && spec.st.spectating, 'spectator is watching');
    assert((await room.host.act('start')).ok, 'visual start');
    await room.until(() => room.host.st.game && room.host.st.game.phase === 'team', 'visual team');
    assert(leaderSeat(room.host.st) === 3 && ladySeatOf(room.host.st) === 2, 'seat 3 leads and the wreath starts on seat 2');

    fs.mkdirSync(OUT, { recursive: true });
    const cdp = 9520;
    chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + cdp, '--user-data-dir=/tmp/chrome-leader-pass-' + process.pid, '--window-size=420,900', url], { stdio: 'ignore' });
    let tab;
    for (let i = 0; i < 40 && !tab; i++) { try { tab = JSON.parse(await get('http://127.0.0.1:' + cdp + '/json/list')).find(t => t.type === 'page'); } catch (e) { await sleep(120); } }
    if (!tab) throw new Error('no chrome');
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    let idn = 0; const pending = new Map();
    ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } });
    await new Promise(r => ws.addEventListener('open', r));
    const send = (method, params = {}) => new Promise((res, rej) => { const i = ++idn; const t = setTimeout(() => rej(new Error(method)), 20000); pending.set(i, v => { clearTimeout(t); res(v); }); ws.send(JSON.stringify({ id: i, method, params })); });
    const evalj = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 600)); return r.result.value; };
    await send('Runtime.enable'); await send('Page.enable');
    const SAFE = { 375: { top: 50, bottom: 34 }, 390: { top: 47, bottom: 34 } };
    async function setSize(w, h) {
      await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
      const safe = SAFE[w];
      await send('Emulation.setSafeAreaInsetsOverride', { insets: { top: safe.top, left: 0, bottom: safe.bottom, right: 0 } });
      await sleep(80);
    }
    async function shot(name) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'));
      console.log('shot', name);
    }
    const person = { ...watcher, guestKey: watchKey, name: '觀眾', avatar: 'cat' };
    const profile = JSON.stringify({ name: person.name, avatar: 'cat', bg: '#ffffff', fx: 'none', pendant: 'none' });
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('cc.token',${JSON.stringify(person.token)});localStorage.setItem('cc.pid',${JSON.stringify(person.user.id)});localStorage.setItem('cc.guest',${JSON.stringify(person.guestKey)});localStorage.setItem('cc.profile',${JSON.stringify(profile)});}catch(e){}` });
    await send('Page.navigate', { url: url + '?g=' + Date.now() });
    for (let i = 0; i < 50; i++) {
      const seat = await evalj(`(() => { const n = document.querySelector('.rt .st.is-lead'); return n ? n.dataset.seat : ''; })()`).catch(() => '');
      if (seat === '3') break;
      await sleep(150);
      if (i === 49) throw new Error('spectator table did not show seat 3');
    }
    async function quiet() {
      for (let i = 0; i < 8; i++) {
        const open = await evalj(`(() => { const m = document.querySelector('#modal'); return !!m && !m.classList.contains('hidden'); })()`);
        if (!open) return;
        await evalj(`(() => { const b = document.querySelector('#modal #ok') || document.querySelector('#modal .btn'); if (b) b.click(); })()`);
        await sleep(120);
      }
    }
    async function marks() {
      return evalj(`(() => {
        const lead = document.querySelector('.rt .st.is-lead');
        const lady = document.querySelector('.rt .st.is-lady');
        const modal = document.querySelector('#modal');
        const open = !!(modal && !modal.classList.contains('hidden'));
        const sheet = document.querySelector('#sheet');
        const crown = lead && lead.querySelector('.mark.crown');
        const cr = crown && crown.getBoundingClientRect();
        const sr = open && sheet ? sheet.getBoundingClientRect() : null;
        const body = (document.body.innerText || '').replace(/\\s+/g, ' ');
        return {
          lead: lead ? Number(lead.dataset.seat) : 0,
          lady: lady ? Number(lady.dataset.seat) : 0,
          open,
          sheet: open ? (sheet.innerText || '').replace(/\\s+/g, ' ').slice(0, 220) : '',
          crownClear: !!(cr && cr.width > 8 && (!sr || cr.bottom < sr.top - 2)),
          center: ((document.querySelector('.rt .ctr') || {}).innerText || '').replace(/\\s+/g, ' '),
          body: body.slice(0, 400),
          leak: /梅林|派西維爾|刺客|莫甘娜|莫德雷德|奧伯倫|忠臣|爪牙|術士|牧師|搗蛋|騙子|蘭斯洛特|不忠|好人陣營|壞人陣營/.test(body),
          w: innerWidth,
        };
      })()`);
    }
    async function frameTable() {
      await evalj(`(() => { const main = document.querySelector('main'); const rt = document.querySelector('.rt'); if (main && rt) main.scrollTop += rt.getBoundingClientRect().top - main.getBoundingClientRect().top - 12; })()`);
      await sleep(60);
    }
    await quiet();
    await setSize(375, 812);
    await frameTable();
    let view = await marks();
    assert(view.lead === 3 && view.lady === 2 && !view.open && !view.leak, 'opening table is seat 3 crown and seat 2 wreath (' + JSON.stringify(view) + ')');
    await shot('leader-open-375.png');
    await setSize(390, 844);
    await frameTable();
    view = await marks();
    assert(view.w === 390 && view.lead === 3 && view.lady === 2 && !view.leak, '390 opening still has the same marks');
    await shot('leader-open-390.png');
    await setSize(375, 812);

    const questLeader = leaderSeat(room.host.st);
    await proposeVote(room, false);
    for (let i = 0; i < 40; i++) {
      const shown = await evalj(`!!document.querySelector('#modal:not(.hidden) .tally.on')`);
      view = await marks();
      if (shown && view.lead === 4) break;
      await sleep(150);
    }
    view = await marks();
    assert(view.lead === 4 && view.lady === 2 && view.open && /組隊被否決/.test(view.sheet) && !view.leak, 'rejection announcement already shows the next crown (' + JSON.stringify(view) + ')');
    assert(leaderSeat(room.host.st) === nextSeat(questLeader, 5), 'server rejection step matches the crown');
    await shot('leader-reject-375.png');
    await quiet();
    await frameTable();
    view = await marks();
    assert(!view.open && view.lead === 4 && view.lady === 2 && /隊長 松鼠/.test(view.center) && !view.leak, 'after the rejection the crown is on seat 4 (' + JSON.stringify(view) + ')');
    await shot('leader-reject-clear-375.png');
    await setSize(390, 844);
    await frameTable();
    view = await marks();
    assert(view.w === 390 && view.lead === 4 && view.lady === 2 && !view.leak, '390 rejection leaves the crown on seat 4');
    await shot('leader-reject-clear-390.png');
    await setSize(375, 812);

    await succeedQuest(room);
    await room.until(() => room.host.st.game.phase === 'team' && room.host.st.game.round === 1, 'quest 2 setup');
    assert(leaderSeat(room.host.st) === 5, 'quest 1, with no lady step, opens quest 2 on seat 5');
    await quiet();

    const beforeLady = leaderSeat(room.host.st);
    await succeedQuest(room);
    await room.until(() => room.host.st.game.phase === 'lady', 'lady');
    assert(room.host.st.game.round === 1, 'lady is still the check for quest 2');
    assert(leaderSeat(room.host.st) === 1 && leaderSeat(room.host.st) === nextSeat(beforeLady, 5), 'quest result passes the crown clockwise onto seat 1');
    assert(ladySeatOf(room.host.st) === 2, 'the wreath stays with the opening holder during the check');
    for (let i = 0; i < 30; i++) {
      view = await marks();
      const questOpen = await evalj(`!!document.querySelector('#modal:not(.hidden) .qr-res')`);
      if (questOpen) break;
      if (view.open && /投票公開/.test(view.sheet)) {
        await evalj(`(() => { const b = document.querySelector('#modal #ok'); if (b) b.click(); })()`);
      }
      await sleep(150);
    }
    for (let i = 0; i < 40; i++) {
      const shown = await evalj(`!!document.querySelector('#modal:not(.hidden) .qr-res.on')`);
      if (shown) break;
      await sleep(200);
    }
    await frameTable();
    view = await marks();
    assert(view.lead === 1 && view.lady === 2 && view.open && /任務/.test(view.sheet) && !view.leak, 'quest announcement and the next crown are on screen together (' + JSON.stringify(view) + ')');
    assert(view.crownClear, 'seat 1 crown is above the result sheet');
    await shot('leader-quest-lady-375.png');
    await setSize(390, 844);
    await frameTable();
    view = await marks();
    assert(view.w === 390 && view.lead === 1 && view.lady === 2 && view.crownClear && !view.leak, '390 keeps the crown clear of the result sheet');
    await shot('leader-quest-lady-390.png');
    await setSize(375, 812);
    await quiet();
    await frameTable();
    view = await marks();
    assert(!view.open && view.lead === 1 && view.lady === 2 && /湖中仙女/.test(view.center) && !view.leak, 'after the announcement the crown stays on seat 1 through the lady check');
    await shot('leader-after-quest-375.png');
    await setSize(390, 844);
    await frameTable();
    view = await marks();
    assert(view.w === 390 && view.lead === 1 && view.lady === 2 && !view.leak, '390 lady check still has seat 1 leading');
    await shot('leader-after-quest-390.png');
    await setSize(375, 812);

    const holderBot = room.bots.find(b => b.st.meId === room.host.st.game.ladyId);
    const target = room.host.st.game.seats.find(s => s.seat === 3);
    assert((await holderBot.act('lady', { id: target.id })).ok, 'lady inspects seat 3');
    await room.until(() => room.host.st.game.phase === 'team' && room.host.st.game.round === 2, 'quest 3 team');
    assert(leaderSeat(room.host.st) === 1, 'finishing the lady check does not pass the crown again');
    assert(ladySeatOf(room.host.st) === 3, 'the wreath moved to the inspected player');
    assert(room.host.st.game.leaderId !== room.host.st.game.ladyId, 'the new lady holder is not the leader');
    await quiet();
    for (let i = 0; i < 24; i++) {
      const gone = await evalj(`document.querySelector('#toast').classList.contains('hidden')`);
      if (gone) break;
      await sleep(150);
    }
    await frameTable();
    view = await marks();
    assert(view.lead === 1 && view.lady === 3 && /第 3 輪/.test(view.center) && !view.leak, 'quest 3 team-building opens with seat 1 (' + JSON.stringify(view) + ')');
    await shot('leader-next-team-375.png');
    await setSize(390, 844);
    await frameTable();
    view = await marks();
    assert(view.w === 390 && view.lead === 1 && view.lady === 3 && !view.leak, '390 quest 3 still opens with seat 1');
    await shot('leader-next-team-390.png');

    room.bots.forEach(b => b.s.close());
    spec.s.close();
    console.log('leader-pass ok');
  } finally {
    stop();
  }
}

(async () => {
  try {
    await randomOpeners();
    await forcedPass();
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    setTimeout(() => process.exit(process.exitCode || 0), 200);
  }
})();
