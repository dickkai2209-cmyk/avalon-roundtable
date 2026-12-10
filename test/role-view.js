// Role draw shows the real private list, not the example circle.
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 3452;
const CDP = 9462;
const APP = 'http://127.0.0.1:' + PORT + '/';
const DATA = '/tmp/roleview-' + Date.now();
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const NAMES = { merlin: '梅林', percival: '派西維爾', servant: '亞瑟的忠臣', assassin: '刺客', morgana: '莫甘娜', mordred: '莫德雷德', oberon: '奧伯倫' };
function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }).on('error', reject);
  });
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

(async () => {
  const fs = require('fs');
  fs.mkdirSync(DATA, { recursive: true });
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0', KEEPALIVE: '0', GM_EMAIL: '', GM_USER_ID: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let chrome;
  const stop = () => { try { chrome && chrome.kill('SIGKILL'); } catch {} try { srv.kill('SIGKILL'); } catch {} };
  process.on('exit', stop);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('server')), 8000);
    srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
  });
  const names = ['甲','乙','丙','丁','戊','己','庚','辛','壬','癸'];
  const people = [];
  for (let i = 0; i < 10; i++) {
    const guestKey = 'rv' + i + 'k' + Date.now().toString(36) + i;
    const j = await fetch(APP + 'api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey, profile: { name: names[i], avatar: 'fox', bg: '#ffffff', fx: 'spot', pendant: 'none' } }) }).then(r => r.json());
    people.push({ ...j, guestKey, name: names[i] });
  }
  const bots = people.map(p => bot(p.guestKey, p.name));
  await Promise.all(bots.map(b => b.ready));
  const made = await bots[0].emit('create', {});
  for (let i = 0; i < 30 && !(bots[0].st && bots[0].st.code); i++) await sleep(40);
  await bots[0].act('capacity', { n: 10 });
  const code = made.room;
  for (let i = 1; i < 10; i++) {
    await bots[i].emit('join', { code });
    const sat = await bots[i].act('sit', { seat: i + 1 });
    if (!sat.ok) throw new Error('sit');
  }
  const started = await bots[0].act('start');
  if (!started.ok) throw new Error('start ' + JSON.stringify(started));
  for (let i = 0; i < 40 && !(bots[0].st.game && bots[0].st.game.me); i++) await sleep(40);

  chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP, '--user-data-dir=/tmp/chrome-roleview-' + Date.now(), '--window-size=420,900', APP], { stdio: 'ignore' });
  let tab;
  for (let i = 0; i < 40 && !tab; i++) { try { tab = JSON.parse(await get('http://127.0.0.1:' + CDP + '/json/list')).find(t => t.type === 'page'); } catch { await sleep(120); } }
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  let idn = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } });
  await new Promise(r => ws.addEventListener('open', r));
  const send = (method, params = {}) => new Promise(res => { const i = ++idn; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalj = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400));
    return r.result.value;
  };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  for (let i = 0; i < 40; i++) { if (await evalj(`!!document.querySelector('[data-a="create"]')`).catch(() => false)) break; await sleep(100); }

  let prevTok = '';
  let stable = 0;
  for (let i = 0; i < 40 && stable < 4; i++) {
    const tok = await evalj(`localStorage.getItem('cc.token') || ''`).catch(() => '');
    if (tok && tok === prevTok) stable += 1; else stable = 0;
    prevTok = tok;
    await sleep(100);
  }
  const wanted = ['merlin', 'percival', 'servant', 'assassin', 'morgana', 'mordred', 'oberon'];
  const seen = new Set();
  try {
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      const role = b.st.game.me.role;
      if (!wanted.includes(role) || seen.has(role)) continue;
      seen.add(role);
      const knows = b.st.game.me.knows || [];
      const expectNames = knows.map(k => b.st.game.seats.find(s => s.id === k.id).name);
      const person = people[i];
      const profile = JSON.stringify({ name: person.name, avatar: 'fox', bg: '#ffffff', fx: 'spot', pendant: 'none' });
      await evalj(`localStorage.setItem('cc.token', ${JSON.stringify(person.token)}); localStorage.setItem('cc.pid', ${JSON.stringify(person.user.id)}); localStorage.setItem('cc.profile', ${JSON.stringify(profile)}); location.replace(${JSON.stringify(APP + '?r=' + role + Date.now())})`);
      let arrived = false;
      for (let n = 0; n < 50; n++) { if (await evalj(`!!document.querySelector('[data-a="role"]')`).catch(() => false)) { arrived = true; break; } await sleep(150); }
      if (!arrived) throw new Error(role + ' did not reach a role view: ' + await evalj(`document.body.innerText.replace(/\\s+/g,' ').slice(0,180)`).catch(() => ''));
      if (!(await evalj(`!!document.querySelector('#flip')`))) {
        await evalj(`document.querySelector('[data-a="role"]').click()`);
        for (let n = 0; n < 30 && !(await evalj(`!!document.querySelector('#flip')`)); n++) await sleep(80);
      }
      if (!(await evalj(`document.querySelector('#flip').classList.contains('on')`))) await evalj(`document.querySelector('#flip').click()`);
      await sleep(80);
      const view = await evalj(`(() => {
        const kn = document.querySelector('#kn');
        const mates = [...document.querySelectorAll('#kn .matepanel .mate b')].map(el => el.textContent);
        const seats = [...document.querySelectorAll('#kn .seatpill')].map(el => el.textContent);
        return {
          ring: !!document.querySelector('.kring'),
          heading: !!(kn && kn.innerText.includes('你開局睇到')),
          name: (document.querySelector('.rname') || {}).textContent || '',
          side: (document.querySelector('.teampill') || {}).textContent || '',
          info: (document.querySelector('.rinfo') || {}).textContent || '',
          mates, seats,
          card: !!document.querySelector('.rcard .rart'),
        };
      })()`);
      assert(!view.ring && !view.heading, role + ' has no example circle');
      assert(view.card && view.name === NAMES[role], role + ' keeps its role card (' + view.name + ')');
      assert(view.side === (['assassin', 'morgana', 'mordred', 'oberon'].includes(role) ? '紅方' : '藍方'), role + ' keeps its faction');
      assert(view.info.length > 8, role + ' keeps the ability text');
      assert(JSON.stringify(view.mates) === JSON.stringify(expectNames), role + ' list is the real known players ' + JSON.stringify(view.mates) + ' vs ' + JSON.stringify(expectNames));
      if (knows.length) assert(view.seats.length === knows.length && view.seats.every(s => /號/.test(s)), role + ' shows seat numbers');
      else assert(view.mates.length === 0, role + ' does not invent a visible-player list');
    }
    assert(seen.size === wanted.length, 'saw every role, missing ' + wanted.filter(r => !seen.has(r)));
    console.log('ROLE VIEW TESTS PASSED');
  } finally {
    try { ws.close(); } catch {}
    stop();
    bots.forEach(b => { try { b.s.close(); } catch {} });
  }
})().catch(e => { console.error(e); process.exit(1); });
