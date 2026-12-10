// The opening 隊長 is a uniform draw among seated players, including 再來一局.
// A later failed proposal still hands the crown to the next seat clockwise.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');
const { pickFirstLeader } = require('../rules');

const PORT = 3497;
const CDP = 9537;
const APP = 'http://127.0.0.1:' + PORT + '/';
const DATA = '/tmp/first-leader-' + Date.now();
const OUT = (process.env.OUT || '/workspace/avalon-artifacts');
const N = 8;
const GAMES = 16;
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function get(url) {
  return new Promise((resolve, reject) => http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }).on('error', reject));
}

function unit() {
  const pinned = [];
  for (let i = 0; i < 24; i++) pinned.push(pickFirstLeader(N, { FORCE_LEADER: '5' }, () => i % N));
  assert(pinned.some(i => i !== 5), 'FORCE_LEADER=5 does not pin the opener when the test hook is off');
  assert(new Set(pinned).size > 1, 'without the test hook the opener follows the supplied draw (' + pinned.join(',') + ')');
  for (let n = 6; n <= 12; n++) {
    assert(pickFirstLeader(n, { FORCE_LEADER: '5', FORCE_LEADER_TEST: '1' }) === 5, n + ' players: test hook 5 is seat 6');
  }
  assert(pickFirstLeader(5, { FORCE_LEADER: '5', FORCE_LEADER_TEST: '1' }) === 0, '5 players: index 5 wraps to seat 1');
  const drawn = [];
  for (let i = 0; i < 48; i++) drawn.push(pickFirstLeader(N, {}) + 1);
  assert(drawn.every(s => s >= 1 && s <= N), 'real draws stay inside the seated range');
  assert(new Set(drawn).size >= 4, '48 openers are not stuck on one seat (' + [...new Set(drawn)].sort((a, b) => a - b).join(',') + ')');
  assert(drawn.some(s => s !== 6), '48 openers are not all seat 6');
  const next = (seat) => seat === N ? 1 : seat + 1;
  assert(next(6) === 7 && next(8) === 1, 'clockwise rotation still steps to the next seat and wraps');
}

function bot(key, name) {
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
  c.ready = new Promise((res, rej) => s.on('connect', async () => {
    const h = await c.emit('hello', { guestKey: key, name });
    if (!h || h.error) rej(new Error(h && h.error || 'hello')); else res(h);
  }));
  return c;
}
const leaderSeat = (st) => {
  const g = st.game;
  const s = g.seats.find(x => x.id === g.leaderId);
  if (!s) throw new Error('missing leader');
  return s.seat;
};

unit();

(async () => {
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });
  const env = {
    ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0',
    GM_EMAIL: '', GM_USER_ID: '', KEEPALIVE: '0',
  };
  delete env.FORCE_LEADER;
  delete env.FORCE_LEADER_TEST;
  const srv = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'inherit'] });
  let chrome;
  const stop = () => { try { chrome && chrome.kill('SIGKILL'); } catch (e) {} try { srv.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', stop);
  try {
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('server')), 8000);
      srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
    });

    const cast = ['狐狸', '小鴨', '熊貓', '松鼠', '刺蝟', '兔子', '水獺', '倉鼠'];
    const avatars = ['fox', 'duck', 'panda', 'squirrel', 'hedgehog', 'bunny', 'otter', 'hamster'];
    const people = [];
    for (let i = 0; i < N; i++) {
      const guestKey = 'fl' + i + Date.now().toString(36);
      const j = await fetch(APP + 'api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey, profile: { name: cast[i], avatar: avatars[i], bg: '#ffffff', fx: 'none', pendant: 'none' } }) }).then(r => r.json());
      people.push({ ...j, guestKey, name: cast[i], avatar: avatars[i] });
    }
    const bots = people.map(p => bot(p.guestKey, p.name));
    await Promise.all(bots.map(b => b.ready));
    const host = bots[0];
    const made = await host.emit('create', {});
    for (let i = 0; i < 40 && !(host.st && host.st.code); i++) await sleep(40);
    const code = made.room || host.st.code;
    for (let i = 1; i < N; i++) {
      await bots[i].emit('join', { code });
      assert((await bots[i].act('sit', { seat: i + 1 })).ok, 'sit ' + (i + 1));
    }
    for (let i = 0; i < 40 && host.st.seated !== N; i++) await sleep(40);
    assert(host.st.seated === N, 'table is full');

    const seats = [];
    async function begin(tag) {
      const before = host.st.game && host.st.game.gid;
      const started = await host.act('start');
      assert(started.ok, tag + ' start ' + JSON.stringify(started));
      for (let i = 0; i < 50 && !(host.st.game && host.st.game.phase === 'team' && host.st.game.gid !== before); i++) await sleep(40);
      const g = host.st.game;
      assert(g && g.phase === 'team' && g.round === 0 && g.gid !== before, tag + ' opens on round 1');
      const seat = leaderSeat(host.st);
      const lady = g.seats.find(s => s.id === g.ladyId);
      const expectLady = seat === 1 ? N : seat - 1;
      assert(lady && lady.seat === expectLady, tag + ' lady stays on the previous seat (' + (lady && lady.seat) + ' vs ' + expectLady + ')');
      seats.push(seat);
      return seat;
    }
    async function rematch() {
      assert((await host.act('endearly')).ok, 'end the round');
      for (let i = 0; i < 40 && !(host.st.game && host.st.game.phase === 'end'); i++) await sleep(40);
      assert((await host.act('lobby')).ok, '再來一局 returns to the lobby');
      for (let i = 0; i < 40 && host.st.game; i++) await sleep(40);
      assert(!host.st.game && host.st.seated === N, 'seats stay filled for the rematch');
    }

    const first = await begin('first game');
    const g0 = host.st.game;
    const leader = bots.find(b => b.st.meId === g0.leaderId);
    const team = g0.seats.slice(0, g0.teamSizes[g0.round]).map(s => s.id);
    assert((await leader.act('propose', { team })).ok, 'leader proposes');
    for (let i = 0; i < 40 && host.st.game.phase !== 'vote'; i++) await sleep(40);
    for (const b of bots) assert((await b.act('vote', { approve: false })).ok, b.name + ' votes no');
    for (let i = 0; i < 40 && !(host.st.game.phase === 'team' && host.st.game.leaderId !== g0.leaderId); i++) await sleep(40);
    const rotated = leaderSeat(host.st);
    const expectNext = first === N ? 1 : first + 1;
    assert(rotated === expectNext, 'a rejected team passes the crown clockwise (' + first + ' -> ' + rotated + ', want ' + expectNext + ')');
    assert(host.st.game.round === 0, 'the same quest keeps its round');

    await rematch();
    for (let k = 1; k < GAMES; k++) {
      await begin('rematch ' + k);
      if (k < GAMES - 1) await rematch();
    }
    const rematches = seats.slice(1);
    console.log('opening seats:', seats.join(','));
    assert(seats.length === GAMES, 'recorded every opener');
    assert(seats.some(s => s !== 6), 'openers are not all seat 6 (' + seats.join(',') + ')');
    assert(new Set(seats).size >= 3, 'openers use more than one or two seats (' + [...new Set(seats)].join(',') + ')');
    assert(rematches.some(s => s !== 6), 'rematches are not all seat 6 (' + rematches.join(',') + ')');
    assert(new Set(rematches).size >= 2, '再來一局 does not keep a single captain');

    await rematch();
    chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP, '--user-data-dir=/tmp/chrome-leader-' + process.pid, '--window-size=420,900', APP], { stdio: 'ignore' });
    let tab;
    for (let i = 0; i < 40 && !tab; i++) { try { tab = JSON.parse(await get('http://127.0.0.1:' + CDP + '/json/list')).find(t => t.type === 'page'); } catch (e) { await sleep(120); } }
    if (!tab) throw new Error('no chrome');
    const ws = new WebSocket(tab.webSocketDebuggerUrl);
    let idn = 0; const pending = new Map();
    ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } });
    await new Promise(r => ws.addEventListener('open', r));
    const send = (method, params = {}) => new Promise((res, rej) => { const i = ++idn; const t = setTimeout(() => rej(new Error(method)), 20000); pending.set(i, v => { clearTimeout(t); res(v); }); ws.send(JSON.stringify({ id: i, method, params })); });
    const evalj = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500)); return r.result.value; };
    await send('Runtime.enable'); await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
    await send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 50, left: 0, bottom: 34, right: 0 } });
    const shots = [];
    let bootScript;
    async function shoot(seat) {
      const person = people[0];
      const profile = JSON.stringify({ name: person.name, avatar: person.avatar, bg: '#ffffff', fx: 'none', pendant: 'none' });
      if (bootScript) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: bootScript });
      const added = await send('Page.addScriptToEvaluateOnNewDocument', { source: `try{localStorage.setItem('cc.token',${JSON.stringify(person.token)});localStorage.setItem('cc.pid',${JSON.stringify(person.user.id)});localStorage.setItem('cc.guest',${JSON.stringify(person.guestKey)});localStorage.setItem('cc.profile',${JSON.stringify(profile)});}catch(e){}` });
      bootScript = added.identifier;
      await send('Page.navigate', { url: APP + '?g=' + Date.now() + '&seat=' + seat });
      let shown = '';
      let lastErr = '';
      for (let i = 0; i < 50; i++) {
        try {
          shown = await evalj(`(() => { const lead = document.querySelector('.rt .st.is-lead'); const ctr = document.querySelector('.rt .ctr'); return (lead && ctr && ctr.innerText.includes('隊長')) ? lead.dataset.seat : ''; })()`);
          lastErr = '';
        } catch (e) { shown = ''; lastErr = String(e).slice(0, 180); }
        if (shown === String(seat)) break;
        await sleep(150);
      }
      if (shown !== String(seat)) {
        const dump = await evalj(`(() => ({ href: location.href, text: document.body.innerText.replace(/\\s+/g,' ').slice(0,240) }))()`).catch(e => String(e).slice(0, 180));
        assert(false, 'the table showed seat ' + seat + ' before the still (' + shown + ') ' + lastErr + ' ' + JSON.stringify(dump));
      }
      for (let i = 0; i < 8; i++) {
        const open = await evalj(`(() => { const m = document.querySelector('#modal'); return !!m && !m.classList.contains('hidden'); })()`);
        if (!open) break;
        await evalj(`(() => { const b = document.querySelector('#modal #ok') || document.querySelector('#modal .btn'); if (b) b.click(); })()`);
        await sleep(150);
      }
      await evalj(`(() => { const main = document.querySelector('main'); const rt = document.querySelector('.rt'); if (main && rt) main.scrollTop += rt.getBoundingClientRect().top - main.getBoundingClientRect().top - 28; })()`);
      await sleep(80);
      const view = await evalj(`(() => {
        const lead = document.querySelector('.rt .st.is-lead');
        const modal = document.querySelector('#modal');
        const num = lead && document.querySelector('.rt > .no[data-seat="' + lead.dataset.seat + '"]');
        const face = lead && lead.querySelector('.av');
        const name = lead && lead.querySelector('.nm');
        const fb = face && face.getBoundingClientRect();
        const nb = name && name.getBoundingClientRect();
        const hit = (el) => { if (!el) return ''; const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + Math.min(r.height / 2, 8); const top = document.elementFromPoint(x, y); return top && (top.closest('.st') === lead || top.closest('.no')) ? 'seat' : (top && top.className) || ''; };
        return {
          seat: lead ? Number(lead.dataset.seat) : 0,
          crown: !!(lead && lead.querySelector('.mark.crown')),
          num: num ? num.textContent.trim() : '',
          center: (document.querySelector('.rt .ctr') || {}).innerText || '',
          modal: !!modal && !modal.classList.contains('hidden'),
          face: fb ? { t: fb.top, b: fb.bottom, l: fb.left, r: fb.right } : null,
          name: nb ? { t: nb.top, b: nb.bottom, text: name.textContent } : null,
          faceHit: hit(face),
          w: innerWidth,
        };
      })()`);
      assert(view.w === 375, 'still is 375 wide (' + view.w + ')');
      assert(view.seat === seat && view.crown && view.num === String(seat), 'still shows seat ' + seat + ' as 隊長 (' + JSON.stringify(view) + ')');
      assert(!view.modal, 'the role card is closed so it does not cover the table');
      assert(view.face && view.name && view.face.t >= 40 && view.name.b <= 812 - 20, 'leader face and name are on screen');
      assert(view.center.includes('隊長'), 'the table centre names the captain');
      const file = 'first-leader-seat-' + seat + '-375.png';
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(OUT, file), Buffer.from(data, 'base64'));
      shots.push({ seat, file });
      console.log('shot', file, 'seat', seat);
    }
    const seenShot = new Set();
    for (let k = 0; k < 12 && shots.length < 2; k++) {
      const seat = await begin('still ' + k);
      if (seat !== 6 && !seenShot.has(seat)) {
        await shoot(seat);
        seenShot.add(seat);
      }
      if (shots.length < 2) await rematch();
    }
    assert(shots.length === 2, 'captured two different opening captains ' + JSON.stringify(shots));
    assert(shots[0].seat !== shots[1].seat && shots.every(s => s.seat !== 6), 'the stills are different and neither is seat 6');
    console.log('STILLS', JSON.stringify(shots));
    for (const b of bots) { try { b.s.close(); } catch (e) {} }
    console.log('first-leader ok');
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    stop();
    setTimeout(() => process.exit(process.exitCode || 0), 200);
  }
})();
