// Hat, crown, wreath, and ear hangers sit above the portrait on the picker and on a seat.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 3537;
const CDP = 9543;
const APP = 'http://127.0.0.1:' + PORT + '/';
const DATA = '/tmp/av-hats-' + Date.now();
const OUT = (process.env.OUT || '/workspace/avalon-artifacts');
const root = path.join(__dirname, '..');
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const HATS = {
  crown: { top: -0.5728, name: '小王冠' },
  santa: { top: -0.565, name: '聖誕小帽' },
  holly: { top: -0.5083, name: '冬青花環', hug: 1 },
  witch: { top: -0.5962, name: '月夜女巫' },
  merlinhat: { top: -0.6015, name: '梅林法師帽' },
  newmoon: { top: -0.539, name: '新月狼人' },
  wolf: { top: -0.36, name: '滿月狼人', height: 1.498, attach: 1 },
};
const STAY = ['bow', 'plume', 'bat', 'ghost', 'halo', 'bolo', 'egg', 'tram', 'taxi', 'vampire', 'pumpkin', 'devil', 'neon', 'laurel', 'coffee', 'foxqiu'];

class Page {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
    this.ws.addEventListener('message', ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id); this.pending.delete(msg.id);
        msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result);
      }
    });
  }
  ready() { return new Promise(r => this.ws.addEventListener('open', r, { once: true })); }
  send(method, params = {}, timeout = 20000) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error('timeout ' + method)); }, timeout);
      this.pending.set(id, { resolve: v => { clearTimeout(t); resolve(v); }, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, timeout = 20000) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeout);
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails).slice(0, 900));
    return r.result && r.result.value;
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const p = path.join(OUT, name + '.png');
    fs.writeFileSync(p, Buffer.from(data, 'base64'));
    console.log('shot', p);
    return p;
  }
}

function post(pathname, body, token) {
  const data = Buffer.from(JSON.stringify(body || {}));
  return new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: PORT, path: pathname, method: 'PUT',
      headers: { 'content-type': 'application/json', 'content-length': data.length, Authorization: 'Bearer ' + token },
    }, res => {
      let d = ''; res.on('data', c => d += c); res.on('end', () => {
        let json = null; try { json = JSON.parse(d); } catch (e) {}
        resolve({ status: res.statusCode, json, body: d });
      });
    });
    req.on('error', reject); req.end(data);
  });
}

function bot(key, name) {
  const s = io(APP, { transports: ['websocket'], forceNew: true });
  const c = { s, st: null, name };
  s.on('state', st => { c.st = st; });
  c.emit = (ev, d) => new Promise(r => s.emit(ev, d, r));
  c.act = (type, data) => c.emit('act', { type, data });
  c.ready = new Promise((res, rej) => s.on('connect', async () => {
    const h = await c.emit('hello', { guestKey: key, name });
    if (!h || h.error) rej(new Error(h && h.error || 'hello')); else res(h);
  }));
  return c;
}

const SAMPLE = `window.__hatSample = (img, face) => {
  const pr = img.getBoundingClientRect();
  const fr = face.getBoundingClientRect();
  if (!img || img.tagName !== 'IMG') {
    return {
      inside: null, upper: null, lower: null, svg: true,
      minY: pr.top, maxY: pr.bottom, headMax: pr.bottom,
      faceTop: fr.top, faceBottom: fr.bottom, faceH: fr.height, faceW: fr.width,
      topRatio: (pr.top - fr.top) / fr.width,
      heightRatio: pr.height / fr.width,
      cls: img ? img.getAttribute('class') || '' : '',
      hits: () => 0,
    };
  }
  const sc = 2;
  const w = Math.max(1, Math.round(pr.width * sc));
  const h = Math.max(1, Math.round(pr.height * sc));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.clearRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  const data = g.getImageData(0, 0, w, h).data;
  const cx = fr.left + fr.width / 2, cy = fr.top + fr.height / 2;
  const rad = Math.max(1, fr.width / 2 - 2);
  let inside = 0, upper = 0, lower = 0, faceBand = 0;
  let minY = 1e9, maxY = -1e9, headMax = -1e9, centerLow = -1e9;
  const hits = (rect) => {
    if (!rect) return 0;
    let n = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < 24) continue;
      const sx = pr.left + x / sc, sy = pr.top + y / sc;
      if (sx >= rect.left && sx <= rect.right && sy >= rect.top && sy <= rect.bottom) n++;
    }
    return n;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3] < 24) continue;
    const sx = pr.left + x / sc, sy = pr.top + y / sc;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
    if (sy < fr.top + fr.height * 0.5 && sy > headMax) headMax = sy;
    if (Math.abs(sx - cx) < fr.width * 0.2 && sy < fr.top + fr.height * 0.5 && sy > centerLow) centerLow = sy;
    const dx = sx - cx, dy = sy - cy;
    if (dx * dx + dy * dy < rad * rad) {
      inside++;
      const rel = (sy - fr.top) / fr.height;
      if (rel > 0.16 && rel < 0.62) faceBand++;
      if (sy < fr.top + fr.height * 0.55) upper++; else lower++;
    }
  }
  return {
    inside, upper, lower, faceBand, hits,
    minY, maxY, headMax: headMax < -1e8 ? null : headMax,
    centerLow: centerLow < -1e8 ? null : centerLow,
    faceTop: fr.top, faceBottom: fr.bottom, faceH: fr.height, faceW: fr.width,
    topRatio: (pr.top - fr.top) / fr.width,
    heightRatio: pr.height / fr.width,
    cls: img.className,
  };
}; 1`;

(async () => {
  const html = read('public/index.html');
  const app = read('public/app.js');
  const css = read('public/style.css');
  assert(html.includes('style.css?v=113') && html.includes('app.js?v=122'), 'style cache is 113 and app cache is 122');
  assert(!html.includes('style.css?v=105') && !html.includes('style.css?v=104') && !html.includes('style.css?v=103') && !html.includes('app.js?v=117') && !html.includes('app.js?v=109') && !html.includes('app.js?v=108') && !html.includes('app.js?v=107'), 'previous style 103 and app 107 are not reused');
  assert(html.includes('review.js?v=4') && html.includes('voice.js?v=7'), 'review stays 4 and voice stays 7');
  assert(app.includes('const PD_V = 12'), 'pendant image cache key is 12');
  assert(!app.includes('const PD_V = 11') && !app.includes('const PD_V = 10'), 'pendant image cache keys 11 and 10 are not reused');
  const hatBlock = app.slice(app.indexOf('const PD_HAT'), app.indexOf('function pdPovClass'));
  for (const id of Object.keys(HATS)) assert(hatBlock.includes(id + ':'), id + ' is a lifted hanger');
  for (const id of STAY) assert(!hatBlock.includes(id + ':'), id + ' is not lifted');
  assert(app.includes('pdPovClass(k)') && app.includes('pdPovClass(pend)') && app.includes('pdPovClass(x[0])'), 'picker, seat, and crop ring share the hat class');
  assert(css.includes('.av-wrap>.pov.hat,\n.pdv>.pov.hat,\n.crop-ring>.pov.hat{right:auto;bottom:auto;z-index:4}'), 'picker, seat, and crop ring share the hat hook');
  const tops = { crown: '-57.28%', santa: '-56.5%', holly: '-50.83%', witch: '-59.62%', merlinhat: '-60.15%', newmoon: '-53.9%', wolf: '-36%' };
  for (const [id, top] of Object.entries(tops)) assert(css.includes('.pov.hat.' + id) && css.includes('top:' + top), id + ' top offset is ' + top);
  assert(css.includes('.pov.hat.wolf{top:-36%;height:149.8%}'), 'wolf box is shorter so the ears attach');
  assert(css.includes('.card.tbl:has(.pov.hat){padding-top:52px}'), 'lobby table leaves room above a raised hat');
  assert(css.includes('env(safe-area-inset-top)'), 'top bar keeps the safe-area inset');
  assert(css.includes('.av-wrap>.pov.coffee'), 'coffee placement is unchanged');
  assert(css.includes('overflow:visible !important') && css.includes('.pdc,.pe-grid button.pdc,.pe-grid .pdc{overflow:visible}'), 'picker cells and avatars do not clip a lifted hat');
  assert(app.includes('Amigosparty') && app.includes('Teddy Design Limited'), 'credits stay Amigosparty / Teddy Design Limited');

  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });
  process.env.DATA_DIR = DATA;
  process.env.DATABASE_URL = '';
  delete require.cache[require.resolve('../db')];
  const db = require('../db');
  await db.init();
  const stamp = Date.now().toString(36);
  const host = await db.createGuest({ guestKey: 'hat-host-' + stamp, name: '梅林', avatar: 'fox', bg: '#fff6ea', pendant: 'none' });
  const mate = await db.createGuest({ guestKey: 'hat-mate-' + stamp, name: '王冠', avatar: 'fox', bg: '#fff6ea', pendant: 'none' });
  const wreath = await db.createGuest({ guestKey: 'hat-wreath-' + stamp, name: '冬青', avatar: 'fox', bg: '#fff6ea', pendant: 'none' });
  const hostToken = await db.createSession(host.id);
  const mateToken = await db.createSession(mate.id);
  const wreathToken = await db.createSession(wreath.id);
  db.flush();
  const saved = JSON.parse(fs.readFileSync(path.join(DATA, 'db.json'), 'utf8'));
  saved.stats = saved.stats || {};
  saved.stats[host.id] = { played: 6, won: 3, mvp: 0, roles: {} };
  saved.stats[mate.id] = { played: 0, won: 0, mvp: 0, roles: {} };
  saved.stats[wreath.id] = { played: 0, won: 0, mvp: 0, roles: {} };
  fs.writeFileSync(path.join(DATA, 'db.json'), JSON.stringify(saved));

  const srv = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0', GM_EMAIL: '', GM_USER_ID: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let chrome;
  const stop = () => { try { chrome && chrome.kill('SIGKILL'); } catch (e) {} try { srv.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', stop);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('server')), 8000);
    srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
  });

  const hostPut = await post('/api/me', { pendant: 'merlinhat', name: '梅林' }, hostToken);
  assert(hostPut.status < 400 && hostPut.json.user.pendant === 'merlinhat', '3 wins unlocks 梅林法師帽 ' + hostPut.body);
  const matePut = await post('/api/me', { pendant: 'crown', name: '王冠' }, mateToken);
  assert(matePut.status < 400 && matePut.json.user.pendant === 'crown', '小王冠 stays free');
  const wreathPut = await post('/api/me', { pendant: 'holly', name: '冬青' }, wreathToken);
  assert(wreathPut.status < 400 && wreathPut.json.user.pendant === 'holly', '冬青花環 stays free');

  chrome = spawn('google-chrome', [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--remote-debugging-port=' + CDP, '--user-data-dir=/tmp/chrome-hats-' + Date.now(), '--window-size=420,900', 'about:blank',
  ], { stdio: 'ignore' });
  try {
    let page;
    for (let i = 0; i < 40 && !page; i++) {
      try { page = JSON.parse(await getText('http://127.0.0.1:' + CDP + '/json/list')).find(t => t.type === 'page'); } catch (e) { await sleep(120); }
    }
    if (!page) throw new Error('no chrome');
    const cdp = new Page(page.webSocketDebuggerUrl);
    await cdp.ready();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    const size = (w, h) => cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });

    const profile = { name: '梅林', avatar: 'fox', bg: '#fff6ea', fx: 'none', pendant: 'merlinhat' };
    await size(375, 812);
    await cdp.send('Page.navigate', { url: APP });
    await cdp.eval(`localStorage.setItem('cc.token', ${JSON.stringify(hostToken)}); localStorage.setItem('cc.pid', ${JSON.stringify(host.id)}); localStorage.setItem('cc.guest', ${JSON.stringify('hat-host-' + stamp)}); localStorage.setItem('cc.profile', ${JSON.stringify(JSON.stringify(profile))});`);
    await cdp.send('Page.navigate', { url: APP });
    const home = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-a="profile"]') && document.querySelector('[data-a="create"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    assert(home, 'home screen is ready');

    async function openPendants() {
      await cdp.eval(`document.querySelector('[data-a="profile"]').click()`);
      const opened = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('.pe-tabs [data-t="pendant"]')) { clearInterval(t); r(document.querySelector('#sheet h2') && document.querySelector('#sheet h2').textContent); } }, 40); setTimeout(() => r(''), 8000); })`);
      assert(opened === '編輯檔案', 'editor title is 編輯檔案 (' + opened + ')');
      await cdp.eval(`document.querySelector('[data-t="pendant"]').click()`);
      const grid = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-pd="merlinhat"] img.pov')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
      assert(grid, 'pendant grid is open');
      await cdp.eval(`document.querySelectorAll('.pe-grid img.pov').forEach(i => { i.loading = 'eager'; }); 1`);
      await cdp.eval(`Promise.all([...document.querySelectorAll('.pe-grid img.pov, .pe-av img')].map(i => i.decode().catch(() => 0)))`);
      await cdp.eval(SAMPLE);
    }

    async function measurePicker() {
      return cdp.eval(`(() => {
        const sample = window.__hatSample;
        const body = document.querySelector('.pe-body');
        const grid = document.querySelector('.pe-grid');
        const out = {};
        const ids = ${JSON.stringify(Object.keys(HATS).concat(STAY))};
        for (const id of ids) {
          const b = document.querySelector('[data-pd="' + id + '"]');
          if (!b) { out[id] = null; continue; }
          const face = b.querySelector('.pdcirc') || b.querySelector('.pdv');
          const img = b.querySelector('img.pov:not(.back)') || b.querySelector('svg.pov');
          const prev = b.previousElementSibling;
          const own = b.querySelector('b');
          const s = sample(img, face);
          const ownR = own ? own.getBoundingClientRect() : null;
          const prevR = prev && prev.querySelector('b') ? prev.querySelector('b').getBoundingClientRect() : null;
          s.onLabel = s.hits(ownR);
          s.onPrev = s.hits(prevR);
          delete s.hits;
          s.name = (own && own.textContent) || '';
          s.overflow = getComputedStyle(b).overflow;
          s.bodyTop = body.getBoundingClientRect().top;
          s.gridTop = grid.getBoundingClientRect().top;
          out[id] = s;
        }
        const preview = document.querySelector('.pe-av .av');
        const prevHat = document.querySelector('.pe-av img.pov.hat');
        out.preview = prevHat ? sample(prevHat, preview) : null;
        if (out.preview) delete out.preview.hits;
        return out;
      })()`);
    }

    function checkPicker(box, label) {
      for (const [id, spec] of Object.entries(HATS)) {
        const s = box[id];
        assert(s && s.name === spec.name, label + ' picker shows ' + spec.name + ' ' + JSON.stringify(s && s.name));
        assert(Math.abs(s.topRatio - spec.top) < 0.03, label + ' ' + id + ' is lifted (' + s.topRatio + ')');
        assert(s.overflow === 'visible', label + ' ' + id + ' cell overflow stays visible');
        if (!spec.attach) assert(s.faceBand === 0, label + ' ' + id + ' leaves the face clear ' + JSON.stringify(s));
        assert(s.minY < s.faceTop - s.faceH * 0.08, label + ' ' + id + ' rises above the circle ' + JSON.stringify(s));
        assert(s.onLabel === 0, label + ' ' + id + ' does not cover its label');
        assert(s.onPrev === 0, label + ' ' + id + ' does not cover the label above');
        if (spec.hug) {
          const cdip = (s.centerLow - s.faceTop) / s.faceH;
          assert(cdip > -0.06 && cdip < 0.08, label + ' ' + id + ' wreath hugs the top of the circle ' + JSON.stringify(s));
          assert(s.inside === 0, label + ' ' + id + ' wreath stays outside the photo ' + JSON.stringify(s));
        } else if (spec.attach) {
          const dip = (s.headMax - s.faceTop) / s.faceH;
          assert(dip > 0.12 && dip < 0.28, label + ' ' + id + ' ears attach into the head ' + JSON.stringify(s));
        } else {
          assert(s.headMax != null && s.headMax <= s.faceTop + s.faceH * 0.12 && s.headMax >= s.faceTop - 4, label + ' ' + id + ' brim sits on the rim ' + JSON.stringify(s));
        }
        if (spec.height) assert(Math.abs(s.heightRatio - spec.height) < 0.04, label + ' wolf box height ' + s.heightRatio);
      }
      assert(box.newmoon.faceBand === 0 && box.newmoon.lower > 0, label + ' 新月狼人 ears sit on the rim and the moon stays low ' + JSON.stringify(box.newmoon));
      assert(box.wolf.maxY > box.wolf.faceBottom - 2, label + ' 滿月狼人 moon stays below the circle');
      for (const id of ['bow', 'plume', 'bat', 'ghost', 'halo', 'bolo', 'egg', 'tram', 'taxi', 'vampire']) {
        const s = box[id];
        assert(s && Math.abs(s.topRatio - (-1 / 3)) < 0.03 && !String(s.cls).includes('hat'), label + ' ' + id + ' stays on the original overlay ' + JSON.stringify(s && { top: s.topRatio, cls: s.cls }));
      }
      assert(box.coffee && String(box.coffee.cls).includes('coffee') && !String(box.coffee.cls).includes('hat'), label + ' coffee keeps its own placement');
      assert(Math.abs(box.coffee.topRatio - (-0.46)) < 0.04, label + ' coffee offset unchanged ' + box.coffee.topRatio);
      assert(box.foxqiu && !String(box.foxqiu.cls).includes('hat'), label + ' frame pendants are unchanged');
      assert(box.preview, label + ' editor preview hat exists');
      if (String(box.preview.cls).includes('wolf')) {
        const dip = (box.preview.headMax - box.preview.faceTop) / box.preview.faceH;
        assert(dip > 0.12 && dip < 0.28, label + ' editor preview wolf ears attach ' + JSON.stringify(box.preview));
      } else {
        assert(box.preview.faceBand === 0 && box.preview.headMax <= box.preview.faceTop + box.preview.faceH * 0.12, label + ' editor preview hat clears the face ' + JSON.stringify(box.preview));
      }
    }

    await openPendants();
    const at375 = await measurePicker();
    checkPicker(at375, '375');
    assert(at375.wolf.minY >= at375.wolf.bodyTop - 1, '375 wolf ears stay inside the picker scroller ' + JSON.stringify({ min: at375.wolf.minY, body: at375.wolf.bodyTop }));
    assert(at375.crown.minY >= at375.crown.bodyTop - 1, '375 crown stays inside the picker scroller ' + JSON.stringify({ min: at375.crown.minY, body: at375.crown.bodyTop }));
    await cdp.eval(`(() => { const body = document.querySelector('.pe-body'); const b = document.querySelector('[data-pd="crown"]'); body.scrollTop = 0; const delta = b.getBoundingClientRect().top - body.getBoundingClientRect().top - 8; body.scrollTop += delta; })()`);
    await sleep(80);
    await cdp.shot('hat-picker-crown-375');
    await cdp.eval(`(() => { const body = document.querySelector('.pe-body'); const b = document.querySelector('[data-pd="newmoon"]'); const delta = b.getBoundingClientRect().top - body.getBoundingClientRect().top - 48; body.scrollTop += delta; })()`);
    await sleep(80);
    await cdp.shot('hat-picker-newmoon-375');
    await cdp.eval(`(() => { const body = document.querySelector('.pe-body'); const b = document.querySelector('[data-pd="merlinhat"]'); const delta = b.getBoundingClientRect().top - body.getBoundingClientRect().top - 48; body.scrollTop += delta; })()`);
    await sleep(80);
    await cdp.shot('hat-picker-merlin-375');

    await size(390, 844);
    await sleep(100);
    await cdp.eval(`Promise.all([...document.querySelectorAll('.pe-grid img.pov')].map(i => i.decode().catch(() => 0)))`);
    const at390 = await measurePicker();
    checkPicker(at390, '390');
    const drift = Math.max(...Object.keys(HATS).map(id => Math.abs(at375[id].topRatio - at390[id].topRatio)));
    assert(drift < 0.02, '375 and 390 use the same hat placement (' + drift + ')');

    await size(375, 812);
    await cdp.eval(`document.querySelector('#modal').click()`);
    const closed = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('#modal').classList.contains('hidden')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 4000); })`);
    assert(closed, 'editor closed');
    await cdp.eval(`document.querySelector('[data-a="create"]').click()`);
    const room = await cdp.eval(`new Promise(r => { const t = setInterval(() => { const code = document.querySelector('.top-code'); if (code && document.querySelector('.rt .st')) { clearInterval(t); r(code.textContent.trim()); } }, 40); setTimeout(() => r(''), 8000); })`);
    assert(/^[A-Z0-9]{4,}$/.test(room), 'room code ' + room);
    await cdp.eval(`document.querySelector('[data-a="cfg"]').click()`);
    const cap = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-a="cap"][data-n="10"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 4000); })`);
    assert(cap, 'capacity sheet opened');
    await cdp.eval(`document.querySelector('[data-a="cap"][data-n="10"]').click()`);
    await sleep(250);
    await cdp.eval(`document.querySelector('[data-a="cfgclose"]').click()`);
    const ten = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelectorAll('.rt .st').length === 10 && document.querySelector('#modal').classList.contains('hidden')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 5000); })`);
    assert(ten, 'lobby is a 10-player table');

    const mateBot = bot('hat-mate-' + stamp, '王冠');
    await mateBot.ready;
    const joined = await mateBot.emit('join', { code: room });
    assert(joined && joined.room === room, '王冠 joined ' + JSON.stringify(joined));
    const sat = await mateBot.act('sit', { seat: 2 });
    assert(sat && sat.ok, '王冠 sat in seat 2 ' + JSON.stringify(sat));
    const wreathBot = bot('hat-wreath-' + stamp, '冬青');
    await wreathBot.ready;
    const wreathJoin = await wreathBot.emit('join', { code: room });
    assert(wreathJoin && wreathJoin.room === room, '冬青 joined');
    const wreathSat = await wreathBot.act('sit', { seat: 10 });
    assert(wreathSat && wreathSat.ok, '冬青 sat in seat 10 ' + JSON.stringify(wreathSat));
    const seated = await cdp.eval(`new Promise(r => { const t = setInterval(() => {
      const a = document.querySelector('.rt .st[data-seat="1"] img.pov.merlinhat');
      const b = document.querySelector('.rt .st[data-seat="2"] img.pov.crown');
      const c = document.querySelector('.rt .st[data-seat="10"] img.pov.holly');
      if (a && b && c) { clearInterval(t); r(1); }
    }, 40); setTimeout(() => r(0), 6000); })`);
    assert(seated, 'seat 1 wears 梅林法師帽, seat 2 wears 小王冠, seat 10 wears 冬青花環');
    await sleep(1400);
    await cdp.eval(`Promise.all([...document.querySelectorAll('.rt img.pov')].map(i => i.decode().catch(() => 0))); ${SAMPLE}`);
    await cdp.eval(`(() => { window.scrollTo(0,0); const main = document.querySelector('main'); if (main) main.scrollTop = 0; return 1; })()`);
    await sleep(80);

    async function measureSeats() {
      return cdp.eval(`(() => {
        const sample = window.__hatSample;
        const bar = document.querySelector('.topbar').getBoundingClientRect();
        const out = { barBottom: bar.bottom, n: document.querySelectorAll('.rt .st').length };
        for (const seat of ['1', '2', '10']) {
          const st = document.querySelector('.rt .st[data-seat="' + seat + '"]');
          const face = st.querySelector('.av');
          const img = st.querySelector('img.pov.hat');
          const nm = st.querySelector('.nm');
          const s = sample(img, face);
          s.onName = s.hits(nm.getBoundingClientRect());
          delete s.hits;
          s.name = nm.textContent;
          s.seatOverflow = getComputedStyle(st).overflow;
          s.wrapOverflow = getComputedStyle(st.querySelector('.av-wrap')).overflow;
          out[seat] = s;
        }
        return out;
      })()`);
    }
    const seats375 = await measureSeats();
    assert(seats375.n === 10, 'ten seats on the ring');
    for (const [seat, id] of [['1', 'merlinhat'], ['2', 'crown'], ['10', 'holly']]) {
      const s = seats375[seat];
      const spec = HATS[id];
      assert(s.faceBand === 0, '375 seat ' + seat + ' portrait is clear ' + JSON.stringify(s));
      if (spec.hug) {
        const cdip = (s.centerLow - s.faceTop) / s.faceH;
        assert(s.inside === 0 && cdip > -0.06 && cdip < 0.08, '375 seat ' + seat + ' wreath hugs the circle ' + JSON.stringify(s));
      } else {
        assert(s.headMax <= s.faceTop + s.faceH * 0.12 && s.headMax >= s.faceTop - 4, '375 seat ' + seat + ' brim rests on the rim ' + JSON.stringify(s));
      }
      assert(Math.abs(s.topRatio - spec.top) < 0.03, '375 seat ' + seat + ' uses the shared offset');
      assert(s.onName === 0, '375 seat ' + seat + ' hat does not cover the name');
      assert(s.minY >= seats375.barBottom + 2, '375 seat ' + seat + ' clears the top bar ' + JSON.stringify({ min: s.minY, bar: seats375.barBottom }));
      assert(s.seatOverflow === 'visible' && s.wrapOverflow === 'visible', '375 seat overflow stays visible');
    }
    await cdp.shot('hat-lobby-seats-375');

    await size(390, 844);
    await sleep(80);
    await cdp.eval(`(() => { window.scrollTo(0,0); const main = document.querySelector('main'); if (main) main.scrollTop = 0; return Promise.all([...document.querySelectorAll('.rt img.pov')].map(i => i.decode().catch(() => 0))); })()`);
    const seats390 = await measureSeats();
    for (const seat of ['1', '2', '10']) {
      const s = seats390[seat];
      assert(s.faceBand === 0 && s.onName === 0, '390 seat ' + seat + ' stays clear ' + JSON.stringify(s));
      assert(s.minY >= seats390.barBottom + 2, '390 seat ' + seat + ' clears the top bar ' + JSON.stringify({ min: s.minY, bar: seats390.barBottom }));
      assert(Math.abs(s.topRatio - seats375[seat].topRatio) < 0.02, '390 seat ' + seat + ' matches 375');
    }
    mateBot.s.close();
    wreathBot.s.close();
  } finally {
    stop();
  }
  console.log('hat pendants ok');
})().catch(err => { console.error(err); process.exit(1); });

function getText(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }).on('error', reject);
  });
}
