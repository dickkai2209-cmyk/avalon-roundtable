'use strict';
// Mic mode can carry a short public line. Seated players type; spectators only read.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 42100 + (process.pid % 500);
const CDP = 43100 + (process.pid % 500);
const ROOT = path.join(__dirname, '..');
const DATA = '/tmp/av-say-' + process.pid;
const OUT = (process.env.OUT || '/workspace/avalon-artifacts');
const URL = 'http://127.0.0.1:' + PORT;
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const kids = [];
const track = (p) => { kids.push(p); return p; };
function killAll() { for (const p of kids) { if (!p || !p.pid) continue; try { process.kill(-p.pid, 'SIGKILL'); } catch (e) { try { p.kill('SIGKILL'); } catch (e2) {} } } }
process.on('exit', killAll);
function get(url) { return new Promise((resolve, reject) => { const req = http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }); req.on('error', reject); req.setTimeout(2500, () => { req.destroy(); reject(new Error('timeout')); }); }); }

function client(name) {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  const c = { s, st: null, name };
  s.on('state', st => { c.st = st; });
  c.emit = (ev, d) => new Promise(r => s.emit(ev, d, r));
  c.act = (t, d) => c.emit('act', { type: t, data: d });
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
const SAY_KEYS = ['id', 'name', 'seat', 't', 'text'];

(async () => {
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

  const names = ['阿明', '小美', '阿強', '家明', '詠詩', '子軒', '嘉欣', '浩然', '曉彤', '柏豪'];
  const people = [];
  for (let i = 0; i < names.length; i++) {
    const guestKey = 'say' + i + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const pendant = i === 9 ? 'bow' : 'none';
    const j = await fetch(URL + '/api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey, profile: { name: names[i], avatar: 'fox', bg: '#fff', fx: 'none', pendant } }) }).then(r => r.json());
    people.push({ ...j, guestKey, name: names[i], pendant });
  }
  const watchKey = 'sayw' + Date.now().toString(36);
  const watcher = await fetch(URL + '/api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey: watchKey, profile: { name: '觀戰', avatar: 'cat', bg: '#fff', fx: 'none', pendant: 'none' } }) }).then(r => r.json());
  const bots = people.map(p => client(p.name));
  const spec = client('觀戰');
  const outsider = client('外人');
  await Promise.all([...bots, spec, outsider].map(b => b.ready));
  for (let i = 0; i < people.length; i++) await bots[i].emit('hello', { guestKey: people[i].guestKey, name: people[i].name });
  await spec.emit('hello', { guestKey: watchKey, name: '觀戰' });
  const outKey = 'sayo' + Date.now().toString(36);
  await outsider.emit('hello', { guestKey: outKey, name: '外人' });
  const made = await bots[0].emit('create', {});
  await until(() => bots[0].st && bots[0].st.code);
  assert((await bots[0].act('capacity', { n: 10 })).ok, 'host opens 10 seats');
  const code = made.room;
  for (let i = 1; i < 10; i++) {
    assert((await bots[i].emit('join', { code })).room === code, 'join ' + i);
    assert((await bots[i].act('sit', { seat: i + 1 })).ok, 'sit ' + (i + 1));
  }
  assert((await spec.emit('join', { code })).room === code, 'spectator joins');
  const other = (await outsider.emit('create', {})).room;
  await until(() => spec.st && spec.st.code === code && outsider.st && outsider.st.code === other);

  assert((await bots[0].emit('table:say', { text: '未開' })).error === '麥克風模式未開啟', 'mode off rejects');
  assert((await bots[0].act('settings', { mic: true })).ok, 'host enables mic mode');
  await until(() => spec.st && spec.st.settings && spec.st.settings.mic === true);
  assert((await spec.emit('table:say', { text: '偷看' })).error === '觀戰中不能輸入', 'spectator cannot send');
  assert((await outsider.emit('table:say', { text: '串房' })).error, 'outsider cannot send into this room');
  const loose = client('未入');
  await loose.ready;
  await loose.emit('hello', { guestKey: 'sayloose' + Date.now().toString(36), name: '未入' });
  assert((await loose.emit('table:say', { text: '唔喺房' })).error === '你不在房間中', 'a socket outside every room cannot send');
  assert((await bots[1].emit('table:say', { text: '   ' })).error === '請輸入文字', 'blank text is dropped');
  assert((await bots[1].emit('table:say', { text: '甲'.repeat(41) })).error === '最多 40 個字', 'server caps the length');
  const nasty = await bots[1].emit('table:say', { text: '<img src=x onerror=alert(1)>' });
  assert(nasty.ok, 'a seated player can send while mic mode is on');
  await until(() => spec.st && Array.isArray(spec.st.says) && spec.st.says.some(l => l && l.text && l.text.includes('onerror')));
  const leaked = spec.st.says[spec.st.says.length - 1];
  assert(SAY_KEYS.every(k => Object.prototype.hasOwnProperty.call(leaked, k)) && Object.keys(leaked).every(k => SAY_KEYS.includes(k)), 'public line is only id, name, seat, text, time ' + JSON.stringify(leaked));
  assert(leaked.name === '小美' && leaked.seat === 2 && leaked.text.includes('<img'), 'spectator reads the typed text and the seat');
  assert(!JSON.stringify(spec.st.says).includes('"role"') && !JSON.stringify(spec.st.says).includes('swordPrivate') && !JSON.stringify(spec.st.says).includes('"side"'), 'the line does not carry a hidden role or a private result');
  const forty = await bots[0].emit('table:say', { text: '字'.repeat(40) });
  assert(forty.ok, '40 characters are accepted');
  await until(() => bots[2].st && bots[2].st.says && bots[2].st.says.some(l => l && l.text === '字'.repeat(40)));
  assert(bots[2].st.says.some(l => l.text === '字'.repeat(40)), 'another seated player sees the line');

  const again = client('再入');
  await again.ready;
  await again.emit('hello', { guestKey: people[0].guestKey, name: '阿明' });
  await until(() => again.st && again.st.code === code && Array.isArray(again.st.says) && again.st.says.length >= 2);
  assert(again.st.says.some(l => l.text && l.text.includes('onerror')), 'rejoin still has the public lines');
  again.s.close();

  assert((await bots[0].act('settings', { mic: false })).ok, 'host turns mic mode off');
  await until(() => spec.st && spec.st.settings && spec.st.settings.mic === false && Array.isArray(spec.st.says) && spec.st.says.length === 0);
  assert((await bots[1].emit('table:say', { text: '關咗' })).error === '麥克風模式未開啟', 'mode off rejects again');
  assert((await bots[0].act('settings', { mic: true })).ok, 'host turns mic mode back on');
  await until(() => spec.st && spec.st.settings && spec.st.settings.mic === true && spec.st.says.length === 0);
  assert(spec.st.says.length === 0, 'turning the mode off clears the lines');

  const dir = '/tmp/chrome-say-' + process.pid;
  fs.mkdirSync(dir, { recursive: true });
  track(spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP, '--user-data-dir=' + dir, '--window-size=420,900', 'about:blank'], { detached: true, stdio: 'ignore' }));
  let tab;
  for (let i = 0; i < 40 && !tab; i++) { try { tab = JSON.parse(await get('http://127.0.0.1:' + CDP + '/json/list')).find(t => t.type === 'page'); } catch (e) { await sleep(120); } }
  if (!tab) throw new Error('no chrome');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  const dev = { ws, id: 0, pending: new Map(), errors: [] };
  ws.addEventListener('message', ev => {
    const msg = JSON.parse(ev.data);
    if (msg.method === 'Runtime.exceptionThrown') dev.errors.push(JSON.stringify(msg.params.exceptionDetails || msg.params).slice(0, 300));
    if (msg.id && dev.pending.has(msg.id)) { const p = dev.pending.get(msg.id); dev.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); }
  });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('cdp')), 5000); ws.addEventListener('open', () => { clearTimeout(t); res(); }); });
  const send = (method, params = {}, timeout = 20000) => new Promise((resolve, reject) => {
    const id = ++dev.id;
    const t = setTimeout(() => { dev.pending.delete(id); reject(new Error('timeout ' + method)); }, timeout);
    dev.pending.set(id, { resolve: v => { clearTimeout(t); resolve(v); }, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evalj = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500));
    return r.result && r.result.value;
  };
  await send('Runtime.enable');
  await send('Page.enable');
  const SAFE = { 375: { top: 50, bottom: 34 }, 390: { top: 47, bottom: 34 } };
  async function setSize(w, h) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    const safe = SAFE[w] || { top: 0, bottom: 0 };
    await send('Emulation.setSafeAreaInsetsOverride', { insets: { top: safe.top, left: 0, bottom: safe.bottom, right: 0 } });
  }
  async function shot(name) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'));
  }
  async function quiet() {
    for (let i = 0; i < 8; i++) {
      const open = await evalj(`(() => { const m = document.querySelector('#modal'); return !!m && !m.classList.contains('hidden'); })()`);
      if (!open) return;
      await evalj(`(() => { const b = document.querySelector('#modal #ok') || document.querySelector('#modal .btn'); if (b) b.click(); })()`);
      await sleep(150);
    }
  }
  const FIT = `(() => {
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: +r.left.toFixed(1), t: +r.top.toFixed(1), r: +r.right.toFixed(1), b: +r.bottom.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
    const over = (a, b) => !!(a && b && a.w > 1 && a.h > 1 && b.w > 1 && b.h > 1 && a.l < b.r - 0.5 && a.r > b.l + 0.5 && a.t < b.b - 0.5 && a.b > b.t + 0.5);
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;left:-999px;padding-bottom:env(safe-area-inset-bottom)';
    document.body.appendChild(probe);
    const inset = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
    probe.remove();
    const header = document.querySelector('.topbar');
    const say = document.querySelector('.mic-say');
    const fab = document.querySelector('.myrole-fab');
    const bar = document.querySelector('.bottombar');
    const input = say && say.querySelector('input');
    const line = document.querySelector('.say-line');
    const blockers = [['header', box(header)], ['say', box(say)], ['fab', box(fab)], ['bar', box(bar)]].filter(x => x[1]);
    const problems = [];
    const watch = new Set(['1', '2', '10']);
    const seats = [];
    for (const s of document.querySelectorAll('.rt .st')) {
      const seat = s.dataset.seat;
      const parts = [];
      s.querySelectorAll('.av, .av-empty, .nm, .mark.crown, .mark.wreath, .mark.sword, .pov, .pick-flag').forEach(el => {
        const b = box(el);
        if (!b || b.w < 1 || b.h < 1) return;
        parts.push({ k: String(el.className).slice(0, 48), ...b });
      });
      const num = document.querySelector('.rt > .no[data-seat="' + seat + '"]');
      if (num) { const b = box(num); if (b) parts.push({ k: 'num', ...b }); }
      seats.push({ seat, parts });
      for (const p of parts) {
        for (const [name, b] of blockers) if (over(p, b)) problems.push('overlap seat ' + seat + ' ' + p.k + ' / ' + name);
        if (watch.has(String(seat))) {
          const hb = header ? header.getBoundingClientRect().bottom : 0;
          if (p.t < hb - 1) problems.push('under header seat ' + seat + ' ' + p.k);
          if (p.t < -1 || p.l < -1 || p.r > innerWidth + 1 || p.b > innerHeight + 1) problems.push('clipped seat ' + seat + ' ' + p.k + ' ' + p.t + ',' + p.b);
        }
      }
    }
    const sayBox = box(say), fabBox = box(fab), lineBox = box(line);
    if (sayBox && fabBox && over(sayBox, fabBox)) problems.push('composer covers 我的身份');
    if (sayBox && sayBox.b > innerHeight - inset + 1) problems.push('composer crosses the home indicator ' + sayBox.b + '/' + (innerHeight - inset));
    if (sayBox && input) {
      const hit = document.elementFromPoint(Math.min(sayBox.l + 28, sayBox.r - 4), (sayBox.t + sayBox.b) / 2);
      if (!hit || !say.contains(hit)) problems.push('input is not the top hit');
    }
    if (fabBox) {
      const hit = document.elementFromPoint((fabBox.l + fabBox.r) / 2, (fabBox.t + fabBox.b) / 2);
      if (!hit || !hit.closest('.myrole-fab')) problems.push('我的身份 is not the top hit');
    }
    if (lineBox) {
      for (const s of seats) for (const p of s.parts) if (String(p.k).split(' ')[0] === 'av' && over(lineBox, p)) problems.push('message covers face ' + s.seat);
    }
    const doc = document.documentElement;
    const faces = seats.map(s => {
      const face = s.parts.find(p => String(p.k).split(' ')[0] === 'av' || String(p.k).includes('av-empty'));
      const name = s.parts.find(p => String(p.k).split(' ')[0] === 'nm');
      return { seat: s.seat, ft: face && face.t, fb: face && face.b, nt: name && name.t, nb: name && name.b };
    });
    return {
      problems, iw: innerWidth, ih: innerHeight, inset, faces,
      headerB: header ? +header.getBoundingClientRect().bottom.toFixed(1) : 0,
      say: sayBox, fab: fabBox, bar: box(bar), line: line ? line.innerText.replace(/\\s+/g, ' ').trim() : '',
      placeholder: input ? input.placeholder : '', button: say ? (say.querySelector('button') || {}).textContent : '',
      sayCount: document.querySelectorAll('.mic-say').length,
      lineCount: document.querySelectorAll('.say-line').length,
      imgs: line ? line.querySelectorAll('img').length : 0,
      sw: doc.scrollWidth, cw: doc.clientWidth,
      seats: seats.filter(s => watch.has(String(s.seat))).map(s => s.seat),
      focused: !!(input && document.activeElement === input),
      oneLine: !!(input && input.getBoundingClientRect().height <= 36 && sayBox && sayBox.h <= 44)
    };
  })()`;
  async function fit(tag) {
    const g = await evalj(FIT);
    assert(!g.problems.length && g.sw <= g.cw + 1, tag + ' layout ' + JSON.stringify(g.problems) + ' ' + JSON.stringify({ say: g.say, fab: g.fab, headerB: g.headerB, faces: g.faces }));
    return g;
  }
  async function resetScroll() {
    await evalj(`(() => { const m = document.querySelector('main'); if (m) m.scrollTop = 0; window.scrollTo(0, 0); })()`);
  }
  async function frameGame() {
    await evalj(`(() => {
      const main = document.querySelector('main');
      if (!main) return;
      const limitOf = () => {
        const nodes = [...document.querySelectorAll('.mic-say, .myrole-fab, .bottombar')];
        const tops = nodes.map(el => el.getBoundingClientRect().top).filter(n => n > 40);
        return (tops.length ? Math.min(...tops) : innerHeight) - 8;
      };
      const parts = () => [...document.querySelectorAll('.rt .st .av, .rt .st .av-empty, .rt .st .nm, .rt .st .mark.crown, .rt .st .mark.wreath, .rt .st .mark.sword, .rt .st .pov, .rt .st .pick-flag, .rt > .no')];
      main.scrollTop = 0;
      for (let i = 0; i < 30; i++) {
        let lowest = 0;
        for (const el of parts()) lowest = Math.max(lowest, el.getBoundingClientRect().bottom);
        const limit = limitOf();
        if (lowest <= limit) break;
        main.scrollTop += Math.ceil(lowest - limit);
      }
    })()`);
  }

  const host = people[0];
  const profile = JSON.stringify({ name: host.name, avatar: 'fox', bg: '#fff', fx: 'none', pendant: 'none' });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.setItem('cc.token', ${JSON.stringify(host.token)}); localStorage.setItem('cc.pid', ${JSON.stringify(host.user.id)}); localStorage.setItem('cc.profile', ${JSON.stringify(profile)}); } catch (e) {}` });
  await send('Page.navigate', { url: URL + '/' });
  for (let i = 0; i < 50; i++) {
    const ok = await evalj(`!!(document.querySelector('.mic-say') && document.querySelectorAll('.rt .st').length === 10)`).catch(() => false);
    if (ok) break;
    if (i === 49) throw new Error('no lobby ' + await evalj(`document.body.innerText.replace(/\\s+/g,' ').slice(0,180)`).catch(() => ''));
    await sleep(150);
  }
  await setSize(375, 812);
  await resetScroll();
  let lobby = await fit('lobby 375');
  assert(lobby.sayCount === 1 && lobby.placeholder === '輸入文字' && lobby.button === '送出' && lobby.oneLine && lobby.seats.length === 3, 'lobby 375 shows one compact composer ' + JSON.stringify(lobby));
  await setSize(390, 844);
  await resetScroll();
  lobby = await fit('lobby 390');
  assert(lobby.sayCount === 1 && lobby.seats.length === 3 && !lobby.fab, 'lobby 390 keeps the composer and has no identity chip yet');

  assert((await bots[0].act('start')).ok, 'game starts');
  await until(() => bots[0].st && bots[0].st.game && bots[0].st.game.phase);
  await evalj(`new Promise(r => { const t0 = Date.now(); const t = setInterval(() => { if (document.querySelector('.track') && document.querySelector('.mic-say') && document.querySelector('.myrole-fab')) { clearInterval(t); r(1); } else if (Date.now() - t0 > 8000) { clearInterval(t); r(0); } }, 40); })`);
  await quiet();
  await setSize(375, 812);
  await frameGame();
  let g = await fit('game empty 375');
  assert(g.sayCount === 1 && g.lineCount === 0 && g.placeholder === '輸入文字' && g.oneLine && g.fab && g.seats.length === 3, 'game 375 shows the empty composer beside 我的身份 ' + JSON.stringify({ say: g.say, fab: g.fab, seats: g.seats }));
  await shot('mic-say-empty-375.png');
  await setSize(390, 844);
  await frameGame();
  g = await fit('game empty 390');
  assert(g.sayCount === 1 && g.lineCount === 0 && g.seats.length === 3, 'game 390 shows the empty composer');
  await shot('mic-say-empty-390.png');

  await setSize(375, 812);
  await frameGame();
  await evalj(`(() => { const i = document.querySelector('.mic-say input'); i.focus(); i.value = '試下'; })()`);
  g = await fit('game focus 375');
  assert(g.focused && g.sayCount === 1, '375 input can take focus');
  await shot('mic-say-focus-375.png');
  await setSize(390, 844);
  await frameGame();
  await evalj(`(() => { const i = document.querySelector('.mic-say input'); i.focus(); })()`);
  g = await fit('game focus 390');
  assert(g.focused, '390 input can take focus');
  await shot('mic-say-focus-390.png');
  await evalj(`(() => { const i = document.querySelector('.mic-say input'); i.value = '自己打'; i.blur(); document.querySelector('.mic-say button').click(); })()`);
  const typed = await evalj(`new Promise(r => { const t0 = Date.now(); const t = setInterval(() => { const line = document.querySelector('.say-line'); if (line && line.textContent.includes('自己打') && line.textContent.includes('阿明')) { clearInterval(t); r(1); } else if (Date.now() - t0 > 5000) { clearInterval(t); r(line ? line.textContent : ''); } }, 40); })`);
  assert(typed === 1, 'the send control posts the typed line ' + typed);

  const said = await bots[1].emit('table:say', { text: '好隊' });
  assert(said.ok, 'seat 2 sends 好隊');
  await evalj(`new Promise(r => { const t0 = Date.now(); const t = setInterval(() => { const line = document.querySelector('.say-line'); if (line && line.textContent.includes('好隊') && line.textContent.includes('小美')) { clearInterval(t); r(1); } else if (Date.now() - t0 > 5000) { clearInterval(t); r(0); } }, 40); })`);
  await setSize(375, 812);
  await frameGame();
  g = await fit('game message 375');
  assert(g.line.includes('好隊') && g.line.includes('小美') && g.imgs === 0 && g.sayCount === 1, '375 shows the parchment line ' + g.line);
  await shot('mic-say-msg-375.png');
  await setSize(390, 844);
  await frameGame();
  g = await fit('game message 390');
  assert(g.line.includes('好隊') && g.seats.length === 3, '390 shows the same line');
  await shot('mic-say-msg-390.png');

  dev.errors.length = 0;
  await send('Page.reload', { ignoreCache: true });
  await evalj(`new Promise(r => { const t0 = Date.now(); const t = setInterval(() => { const line = document.querySelector('.say-line'); if (document.querySelector('.mic-say') && line && line.textContent.includes('好隊')) { clearInterval(t); r(1); } else if (Date.now() - t0 > 8000) { clearInterval(t); r(0); } }, 40); })`);
  await quiet();
  assert(!dev.errors.length, 'refresh does not throw ' + dev.errors.join(' | '));
  await frameGame();
  g = await fit('game refresh 390');
  assert(g.line.includes('好隊') && g.sayCount === 1, 'refresh keeps the composer and the latest line');

  assert((await bots[0].act('settings', { mic: false })).ok, 'mic mode off for the still');
  await evalj(`new Promise(r => { const t0 = Date.now(); const t = setInterval(() => { if (!document.querySelector('.mic-say') && !document.querySelector('.say-line') && !document.querySelector('.seat-mic')) { clearInterval(t); r(1); } else if (Date.now() - t0 > 5000) { clearInterval(t); r(0); } }, 40); })`);
  await setSize(390, 844);
  await frameGame();
  g = await fit('game off 390');
  assert(g.sayCount === 0 && g.lineCount === 0 && g.seats.length === 3, '390 mic off removes the composer and the line');
  await shot('mic-say-off-390.png');
  await setSize(375, 812);
  await frameGame();
  g = await fit('game off 375');
  assert(g.sayCount === 0 && g.lineCount === 0 && g.placeholder === '' && g.seats.length === 3, '375 mic off leaves no input and no empty slot');
  await shot('mic-say-off-375.png');

  try { ws.close(); } catch (e) {}
  [loose, ...bots, spec, outsider].forEach(b => { try { b.s.close(); } catch (e) {} });
  console.log('MIC SAY TESTS PASSED');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
