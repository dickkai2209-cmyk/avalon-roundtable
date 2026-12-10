// The private evil lake result is a crimson card. Good stays blue, and others never receive the side.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { io } = require('socket.io-client');

const PORT = 3459;
const CDP = 9481;
const APP = 'http://127.0.0.1:' + PORT + '/';
const DATA = '/tmp/lady-color-' + Date.now();
const OUT = (process.env.OUT || '/workspace/avalon-artifacts');
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
function decodePng(buf) {
  if (buf[0] !== 0x89 || buf.toString('ascii', 1, 4) !== 'PNG') throw new Error('not png');
  let pos = 8, width, height, color;
  const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const typ = buf.toString('ascii', pos + 4, pos + 8);
    const chunk = buf.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (typ === 'IHDR') {
      width = chunk.readUInt32BE(0);
      height = chunk.readUInt32BE(4);
      color = chunk[9];
      if (chunk[8] !== 8 || chunk[12] !== 0 || (color !== 2 && color !== 6)) throw new Error('png format ' + color);
    } else if (typ === 'IDAT') idat.push(chunk);
    else if (typ === 'IEND') break;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = color === 2 ? 3 : 4;
  const stride = width * bpp;
  const rows = [];
  let i = 0;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const f = raw[i++];
    const row = Buffer.from(raw.subarray(i, i + stride));
    i += stride;
    if (f === 1) {
      for (let x = 0; x < stride; x++) row[x] = (row[x] + (x >= bpp ? row[x - bpp] : 0)) & 255;
    } else if (f === 2) {
      for (let x = 0; x < stride; x++) row[x] = (row[x] + prev[x]) & 255;
    } else if (f === 3) {
      for (let x = 0; x < stride; x++) row[x] = (row[x] + (((x >= bpp ? row[x - bpp] : 0) + prev[x]) >> 1)) & 255;
    } else if (f === 4) {
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? row[x - bpp] : 0;
        const b = prev[x];
        const c = x >= bpp ? prev[x - bpp] : 0;
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        const pr = (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
        row[x] = (row[x] + pr) & 255;
      }
    } else if (f !== 0) throw new Error('png filter ' + f);
    rows.push(row);
    prev = row;
  }
  return { width, height, bpp, rows };
}
function meanRgb(png) {
  let r = 0, g = 0, b = 0, n = 0, red = 0;
  for (const row of png.rows) {
    for (let x = 0; x < png.width; x++) {
      const o = x * png.bpp;
      const R = row[o], G = row[o + 1], B = row[o + 2];
      r += R; g += G; b += B; n++;
      if (R > B + 30 && R > G + 15 && R > 90) red++;
    }
  }
  return { r: Math.round(r / n), g: Math.round(g / n), b: Math.round(b / n), red: red / n, n, w: png.width, h: png.height };
}
function pxLine(px) { return px.r + ',' + px.g + ',' + px.b + ' red ' + px.red.toFixed(2); }
function get(url) {
  return new Promise((resolve, reject) => http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }).on('error', reject));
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
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0', GM_EMAIL: '', GM_USER_ID: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let chrome;
  const stop = () => { try { chrome && chrome.kill('SIGKILL'); } catch {} try { srv.kill('SIGKILL'); } catch {} };
  process.on('exit', stop);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('server')), 8000);
    srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
  });
  const names = ['甲','乙','丙','丁','戊','己','庚','辛'];
  const people = [];
  for (let i = 0; i < 8; i++) {
    const guestKey = 'lc' + i + Date.now().toString(36);
    const j = await fetch(APP + 'api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey, profile: { name: names[i], avatar: 'fox', bg: '#ffffff', fx: 'spot', pendant: 'none' } }) }).then(r => r.json());
    people.push({ ...j, guestKey, name: names[i] });
  }
  const bots = people.map(p => bot(p.guestKey, p.name));
  await Promise.all(bots.map(b => b.ready));
  const made = await bots[0].emit('create', {});
  for (let i = 0; i < 30 && !(bots[0].st && bots[0].st.code); i++) await sleep(40);
  await bots[0].act('capacity', { n: 8 });
  const code = made.room;
  for (let i = 1; i < 8; i++) {
    await bots[i].emit('join', { code });
    if (!(await bots[i].act('sit', { seat: i + 1 })).ok) throw new Error('sit');
  }
  if (!(await bots[0].act('start')).ok) throw new Error('start');
  for (let i = 0; i < 40 && !(bots[0].st.game && bots[0].st.game.me); i++) await sleep(40);
  const gme = () => bots[0].st.game;
  async function until(pred, label) {
    for (let i = 0; i < 80; i++) { if (pred()) return; await sleep(40); }
    throw new Error('timeout ' + label + ' ' + (gme() && gme().phase));
  }
  async function mission() {
    const g = gme();
    const team = g.seats.slice(0, g.teamSizes[g.round]).map(s => s.id);
    const leader = bots.find(b => b.st.meId === g.leaderId);
    if (!(await leader.act('propose', { team })).ok) throw new Error('propose');
    await until(() => gme().phase === 'vote', 'vote');
    for (const b of bots) {
      const r = await b.act('vote', { approve: true });
      if (!r.ok && !(r.error && /已經/.test(r.error))) throw new Error('vote');
    }
    await until(() => gme().phase === 'quest', 'quest');
    for (const b of bots) {
      if (!gme().team.includes(b.st.meId)) continue;
      if (!(await b.act('quest', { success: true })).ok) throw new Error('quest');
    }
    await until(() => gme().phase !== 'quest', 'after quest');
  }
  await mission();
  await mission();
  await until(() => gme().phase === 'lady', 'lady');
  const merlin = bots.find(b => b.st.game.me.role === 'merlin');
  const evilIds = new Set((merlin.st.game.me.knows || []).map(k => k.id));
  const ladyId = gme().ladyId;
  const target = [...evilIds].find(id => id !== ladyId);
  if (!target) throw new Error('no evil target');
  const holder = bots.find(b => b.st.meId === ladyId);
  const person = people[bots.indexOf(holder)];

  chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP, '--user-data-dir=/tmp/chrome-lady-' + Date.now(), '--window-size=420,900', APP], { stdio: 'ignore' });
  let tab;
  for (let i = 0; i < 40 && !tab; i++) { try { tab = JSON.parse(await get('http://127.0.0.1:' + CDP + '/json/list')).find(t => t.type === 'page'); } catch { await sleep(120); } }
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  let idn = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } });
  await new Promise(r => ws.addEventListener('open', r));
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++idn; const t = setTimeout(() => rej(new Error(method)), 15000); pending.set(i, v => { clearTimeout(t); res(v); }); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalj = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 400)); return r.result.value; };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  const profile = JSON.stringify({ name: person.name, avatar: 'fox', bg: '#ffffff', fx: 'spot', pendant: 'none' });
  await evalj(`localStorage.setItem('cc.token', ${JSON.stringify(person.token)}); localStorage.setItem('cc.pid', ${JSON.stringify(person.user.id)}); localStorage.setItem('cc.profile', ${JSON.stringify(profile)}); location.replace(${JSON.stringify(APP)})`);
  for (let i = 0; i < 50; i++) { if (await evalj(`!!document.querySelector('.rt')`).catch(() => false)) break; await sleep(120); }
  if (!(await holder.act('lady', { id: target })).ok) throw new Error('lady');
  for (let i = 0; i < 40; i++) { if (await evalj(`!!document.querySelector('#flip')`).catch(() => false)) break; await sleep(100); }
  await evalj(`document.querySelector('#flip').click()`);
  for (let i = 0; i < 20; i++) { if (await evalj(`document.querySelector('#flip').classList.contains('on')`)) break; await sleep(80); }
  for (let i = 0; i < 40; i++) {
    const t = await evalj(`getComputedStyle(document.querySelector('#flip .in')).transform`);
    const m = String(t || '').match(/matrix3d\(\s*(-?[\d.]+)/);
    if (m && Number(m[1]) < -0.98) break;
    if (i === 39) throw new Error('lady card did not finish turning');
    await sleep(50);
  }
  const setSide = (side) => {
    const text = side === 'good' ? '好人陣營' : '壞人陣營';
    return evalj(`(() => {
      const rc = document.querySelector('.rc.lady-reveal');
      const rn = rc.querySelector('.rn');
      rc.classList.remove('good', 'evil');
      rc.classList.add(${JSON.stringify(side)});
      rn.textContent = ${JSON.stringify(text)};
      const art = getComputedStyle(rc.querySelector('.art'));
      return {
        text: rn.textContent,
        color: getComputedStyle(rn).color,
        align: getComputedStyle(rn).textAlign,
        border: getComputedStyle(rc).borderTopColor,
        bg: getComputedStyle(rc).backgroundImage,
        filter: art.filter,
        artBg: art.backgroundImage,
        blend: art.backgroundBlendMode,
        artColor: art.backgroundColor,
      };
    })()`);
  };
  const artMean = async () => {
    const box = await evalj(`(() => {
      const r = document.querySelector('.rc.lady-reveal .art').getBoundingClientRect();
      const m = 0.12;
      return { x: r.x + r.width * m, y: r.y + r.height * m, width: r.width * (1 - 2 * m), height: r.height * (1 - 2 * m) };
    })()`);
    if (!(box && box.width > 20 && box.height > 20)) throw new Error('art box ' + JSON.stringify(box));
    const shot = await send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height), scale: 1 },
    });
    return meanRgb(decodePng(Buffer.from(shot.data, 'base64')));
  };
  const shot = async (name) => {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'));
  };
  const fullyRed = (px) => px.r > px.g + 70 && px.r > px.b + 60 && px.red > 0.85;
  const notRed = (px) => px.red < 0.25 && px.r < px.g + px.b;
  const look = await setSide('evil');
  const evilPx = await artMean();
  assert(look.text === '壞人陣營', 'the private card says 壞人陣營');
  assert(look.color === 'rgb(255, 255, 255)', 'evil label is light on the crimson card (' + look.color + ')');
  assert(look.border === 'rgb(255, 48, 72)', 'evil card border is crimson (' + look.border + ')');
  assert(/228, 37, 60|e4253c/i.test(look.bg), 'evil card surface is a red gradient');
  assert(look.blend === 'multiply' && look.artColor === 'rgb(255, 42, 62)', 'evil art is multiplied by crimson (' + look.blend + ' ' + look.artColor + ')');
  assert(look.filter === 'none' && /lady/.test(look.artBg), 'the illustration stays the lake picture');
  assert(fullyRed(evilPx), 'evil art pixels are fully red (' + pxLine(evilPx) + ')');
  assert(look.align === 'center', 'alignment is unchanged');
  await shot('lady-evil-red-375.png');
  await shot('lady-evil-result.png');
  const good = await setSide('good');
  const goodPx = await artMean();
  assert(good.text === '好人陣營', 'the good card says 好人陣營');
  assert(good.color === 'rgb(255, 255, 255)' && good.border === 'rgb(127, 176, 255)' && good.bg === 'none', 'good card keeps its own blue frame');
  assert(good.blend === 'normal' && (good.artColor === 'rgba(0, 0, 0, 0)' || good.artColor === 'transparent'), 'good art is not given a red wash (' + good.blend + ' ' + good.artColor + ')');
  assert(good.filter === 'none' && /lady/.test(good.artBg), 'good illustration stays the lake picture');
  assert(notRed(goodPx), 'good art pixels stay non-red (' + pxLine(goodPx) + ')');
  await shot('lady-good-375.png');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await evalj(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  await setSide('evil');
  const evil390 = await artMean();
  assert(fullyRed(evil390), '390 evil art pixels are fully red (' + pxLine(evil390) + ')');
  await shot('lady-evil-red-390.png');
  await setSide('good');
  const good390 = await artMean();
  assert(notRed(good390), '390 good art pixels stay non-red (' + pxLine(good390) + ')');
  await shot('lady-good-390.png');
  const others = bots.filter(b => b !== holder);
  assert(others.every(b => (b.st.game.ladyLog || []).every(l => l.side == null)), 'other players are not told the side');
  assert(holder.st.game.ladyLog.some(l => l.side === 'evil' && l.target === target), 'the holder still receives the evil result');
  console.log('LADY COLOR TEST PASSED', look.border);
  try { ws.close(); } catch {}
  stop();
  bots.forEach(b => { try { b.s.close(); } catch {} });
})().catch(e => { console.error(e); process.exit(1); });
