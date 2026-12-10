// Waiting lobby: tapping your own face or charm opens the existing profile editor.
// Other seats, empty seats, spectators, and a live game do not.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 35220 + (process.pid % 300);
const CDP_PORT = 46220 + (process.pid % 300);
const APP = 'http://127.0.0.1:' + PORT + '/';
const ROOT = path.join(__dirname, '..');
const DATA = '/tmp/av-lobby-look-' + process.pid;
const OUT = process.env.OUT || '/opt/cursor/artifacts';
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
const appSrc = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
assert(html.includes('style.css?v=104') && html.includes('app.js?v=108') && html.includes('review.js?v=4') && html.includes('voice.js?v=5'), 'style cache is 104, app cache is 108, review stays 4, voice stays 5');
assert(!html.includes('app.js?v=107') && !html.includes('app.js?v=105') && !html.includes('app.js?v=95') && !html.includes('app.js?v=94') && !html.includes('app.js?v=93') && !html.includes('app.js?v=92') && !html.includes('app.js?v=91') && !html.includes('app.js?v=90') && !html.includes('app.js?v=89') && !html.includes('style.css?v=103') && !html.includes('style.css?v=98') && !html.includes('style.css?v=97') && !html.includes('style.css?v=96') && !html.includes('style.css?v=95') && !html.includes('style.css?v=94') && !html.includes('style.css?v=93'), 'previous style 103 and app 107 are not reused');
assert(appSrc.includes('Amigosparty · Teddy Design Limited') && appSrc.includes('原創美術'), 'credits and original-art line stay');
const ownFn = appSrc.slice(appSrc.indexOf('function lobbyOwnLook'), appSrc.indexOf('function lobbyHtml'));
assert(ownFn.includes('!S.game') && ownFn.includes('!S.spectating') && ownFn.includes('S.mySeat'), 'shortcut requires a seated player in the waiting lobby');
const lobbyFn = appSrc.slice(appSrc.indexOf('function lobbyHtml'), appSrc.indexOf('function voteAskHtml'));
assert(lobbyFn.includes('lobbyLook: lobbyOwnLook()'), 'lobby table opts into the shortcut');
const gameFn = appSrc.slice(appSrc.indexOf('function gameHtml'), appSrc.indexOf('function floorClock'));
assert(!gameFn.includes('lobbyLook'), 'the live table does not offer the shortcut');
const handler = appSrc.slice(appSrc.indexOf("case 'lobbylook'"), appSrc.indexOf("case 'hostrelease'"));
assert(handler.includes('editProfile()') && handler.includes('seat.dataset.id !== S.meId') && !handler.includes('act('), 'the tap reuses the profile editor and refuses another seat');
assert(!appSrc.includes('data-a="move"') && !appSrc.includes('換座'), 'cancelled seat-move is not revived');
const prof = serverSrc.slice(serverSrc.indexOf("socket.on('profile'"), serverSrc.indexOf("socket.on('create'"));
assert(/!room\.game \|\| room\.game\.phase === 'end'/.test(prof), 'a live game still ignores a profile broadcast');

function get(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); });
    req.on('error', reject);
    req.setTimeout(2500, () => { req.destroy(); reject(new Error('timeout')); });
  });
}
class CDP {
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
  ready() { return new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('cdp')), 5000); this.ws.addEventListener('open', () => { clearTimeout(t); res(); }, { once: true }); }); }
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
    return p;
  }
}

const SAFE = { 375: { top: 50, bottom: 34 }, 390: { top: 47, bottom: 34 } };
function bot(guestKey, name) {
  const s = io(APP, { transports: ['websocket'], forceNew: true });
  const c = { s, st: null, name };
  s.on('state', st => { c.st = st; });
  c.emit = (ev, d) => new Promise(r => s.emit(ev, d, r));
  c.act = (type, data) => c.emit('act', { type, data });
  c.ready = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('connect ' + name)), 8000);
    s.on('connect', async () => {
      clearTimeout(t);
      const h = await c.emit('hello', { guestKey, name });
      if (!h || h.error) rej(new Error((h && h.error) || 'hello'));
      else res(h);
    });
  });
  return c;
}

(async () => {
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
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

  const stamp = Date.now().toString(36);
  const specs = [
    ['Dickson', 'fox', 'frostmirror', 'spot', '#fff6ea'],
    ['乙', 'panda', 'frostmirror', 'spot', '#ffffff'],
    ['觀戰', 'cat', 'none', 'spot', '#ffffff'],
    ['丙', 'fox', 'none', 'spot', '#ffffff'],
    ['丁', 'fox', 'none', 'spot', '#ffffff'],
    ['戊', 'fox', 'none', 'spot', '#ffffff'],
  ];
  const people = [];
  for (let i = 0; i < specs.length; i++) {
    const [name, avatar, pendant, fx, bg] = specs[i];
    const guestKey = 'look' + i + stamp;
    const j = await fetch(APP + 'api/auth/guest', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ guestKey, profile: { name, avatar, bg, fx, pendant } }),
    }).then(r => r.json());
    people.push({ ...j, guestKey, name, avatar, pendant, fx, bg });
  }
  const bots = people.map(p => bot(p.guestKey, p.name));
  await Promise.all(bots.map(b => b.ready));
  const made = await bots[0].emit('create', {});
  const code = made.room;
  if (!code) throw new Error('no room');
  const cap = await bots[0].act('capacity', { n: 10 });
  assert(cap.ok, 'host sets a 10-seat table');
  for (let i = 0; i < 40 && !(bots[0].st && bots[0].st.capacity === 10 && bots[0].st.mySeat === 1); i++) await sleep(40);
  assert(bots[0].st && bots[0].st.mySeat === 1 && bots[0].st.seated === 1, 'host is alone on seat 1');

  chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/chrome-lobby-look-' + process.pid, '--window-size=420,900', APP], { stdio: 'ignore' });
  let tab;
  for (let i = 0; i < 40 && !tab; i++) { try { tab = JSON.parse(await get('http://127.0.0.1:' + CDP_PORT + '/json/list')).find(t => t.type === 'page'); } catch (e) { await sleep(120); } }
  if (!tab) throw new Error('no chrome');
  const cdp = new CDP(tab.webSocketDebuggerUrl);
  await cdp.ready();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  const evalj = (expression, timeout) => cdp.eval(expression, timeout);
  let viewW = 375;
  async function forceSafe() {
    const safe = SAFE[viewW] || { top: 0, bottom: 0 };
    return evalj(`(() => {
      const el = document.createElement('div');
      el.style.cssText = 'position:absolute;left:-999px;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
      document.body.appendChild(el);
      const cs = getComputedStyle(el);
      const t = parseFloat(cs.paddingTop) || 0;
      const b = parseFloat(cs.paddingBottom) || 0;
      el.remove();
      let s = document.getElementById('safe-test');
      if (t >= ${safe.top} - 0.5 && b >= ${safe.bottom} - 0.5) { if (s) s.textContent = ''; return 'env'; }
      if (!s) { s = document.createElement('style'); s.id = 'safe-test'; document.head.appendChild(s); }
      s.textContent = ${JSON.stringify('.topbar{padding-top:' + safe.top + 'px !important}body{padding-bottom:' + safe.bottom + 'px !important}main{padding-bottom:calc(108px + ' + safe.bottom + 'px) !important}.bottombar{padding-bottom:calc(10px + ' + safe.bottom + 'px) !important}.pe-bot{padding-bottom:calc(12px + ' + safe.bottom + 'px) !important}')};
      return 'inject';
    })()`);
  }
  async function setSize(w, h) {
    viewW = w;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    const safe = SAFE[w] || { top: 0, bottom: 0 };
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: safe.top, left: 0, bottom: safe.bottom, right: 0 } }).catch(() => {});
    await forceSafe();
  }
  async function asUser(person) {
    const profile = JSON.stringify({ name: person.name, avatar: person.avatar, bg: person.bg, fx: person.fx, pendant: person.pendant });
    for (let i = 0; i < 40; i++) {
      const ready = await evalj(`location.origin === ${JSON.stringify('http://127.0.0.1:' + PORT)} && !!document.body`).catch(() => false);
      if (ready) break;
      await sleep(80);
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const marker = '?look=' + person.user.id + attempt;
      await evalj(`localStorage.setItem('cc.token', ${JSON.stringify(person.token)}); localStorage.setItem('cc.pid', ${JSON.stringify(person.user.id)}); localStorage.setItem('cc.guest', ${JSON.stringify(person.guestKey)}); localStorage.setItem('cc.profile', ${JSON.stringify(profile)}); location.replace(${JSON.stringify(APP + marker)})`);
      for (let i = 0; i < 50; i++) {
        const ready = await evalj(`location.href.includes(${JSON.stringify(marker)}) && !!document.querySelector('.rt .st') && ((document.querySelector('.rhead') || {}).innerText || '').length > 0`).catch(() => false);
        if (ready) { await forceSafe(); return; }
        await sleep(120);
      }
    }
    throw new Error('no lobby for ' + person.name);
  }
  async function tap(sel) {
    const info = await evalj(`(() => {
      const el = document.querySelector(${JSON.stringify(sel)});
      if (!el) return { ok: 0, missing: ${JSON.stringify(sel)} };
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      const action = hit && hit.closest ? hit.closest('[data-a]') : null;
      return {
        ok: 1, x, y,
        tag: hit ? hit.tagName : '',
        cls: hit && hit.getAttribute ? (hit.getAttribute('class') || '') : '',
        a: action ? action.getAttribute('data-a') : '',
        seat: action && action.closest('.st') ? action.closest('.st').dataset.seat : ''
      };
    })()`);
    if (!info || !info.ok) return info;
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', clickCount: 1 });
    await sleep(40);
    const after = await evalj(`(() => {
      const h2 = document.querySelector('#sheet h2');
      return {
        title: h2 ? h2.textContent : '',
        hidden: document.querySelector('#modal').classList.contains('hidden'),
        tabs: [...document.querySelectorAll('.pe-tabs button')].map(b => b.textContent).join(',')
      };
    })()`);
    return { ...info, ...after };
  }
  async function dismiss() {
    await evalj(`(() => { const m = document.querySelector('#modal'); if (m && !m.classList.contains('hidden') && m.id === 'modal') m.click(); })()`);
    for (let i = 0; i < 30; i++) {
      if (await evalj(`document.querySelector('#modal').classList.contains('hidden')`)) return;
      await sleep(40);
    }
    throw new Error('modal stayed open');
  }
  function sheetTitle() {
    return evalj(`document.querySelector('#modal').classList.contains('hidden') ? '' : ((document.querySelector('#sheet h2') || {}).textContent || '')`);
  }
  async function fit(label) {
    const safe = SAFE[viewW];
    const box = await evalj(`(() => {
      const doc = document.documentElement;
      const bar = document.querySelector('.topbar');
      const head = document.querySelector('.rhead');
      const save = document.querySelector('.pe-save');
      const sheet = document.querySelector('#modal.hidden') ? null : document.querySelector('.sheet');
      const sr = save ? save.getBoundingClientRect() : null;
      const sh = sheet ? sheet.getBoundingClientRect() : null;
      const hb = head ? head.getBoundingClientRect() : null;
      return {
        sw: doc.scrollWidth, cw: doc.clientWidth, iw: innerWidth, ih: innerHeight,
        pad: bar ? getComputedStyle(bar).paddingTop : '',
        headTop: hb ? hb.top : null,
        saveTop: sr ? sr.top : null,
        saveBottom: sr ? sr.bottom : null,
        sheetLeft: sh ? sh.left : null,
        sheetRight: sh ? sh.right : null,
        text: (document.querySelector('#app').innerText || '').slice(0, 240)
      };
    })()`);
    assert(box.iw === viewW && box.sw <= box.cw + 1, label + ' stays on a ' + viewW + ' column ' + JSON.stringify(box));
    assert(parseFloat(box.pad) >= safe.top - 1, label + ' top bar keeps the safe area (' + box.pad + ')');
    if (box.headTop != null) assert(box.headTop >= safe.top - 1, label + ' lobby header sits below the notch');
    if (box.saveTop != null) assert(box.saveTop < box.ih && box.saveBottom > box.ih - 160, label + ' save control stays the sheet footer ' + JSON.stringify(box));
    if (box.sheetLeft != null) assert(box.sheetLeft >= -1 && box.sheetRight <= box.iw + 1, label + ' editor stays inside the screen');
    return box;
  }

  try {
    await setSize(375, 812);
    await asUser(people[0]);
    const lobby = await evalj(`(() => {
      const seat = document.querySelector('.rt .st[data-seat="1"]');
      const nm = seat && seat.querySelector('.nm');
      const empty = [...document.querySelectorAll('.rt .st.empty')];
      const looks = [...document.querySelectorAll('[data-a="lobbylook"]')].map(el => (el.closest('.st') || {}).dataset.seat || '');
      const pal = seat && seat.querySelector('.pd-pal');
      return {
        head: (document.querySelector('.rhead') || {}).innerText || '',
        center: (document.querySelector('.seatcount') || {}).innerText || '',
        name: nm ? nm.textContent : '',
        color: nm ? getComputedStyle(nm).color : '',
        pills: seat ? seat.innerText : '',
        empty: empty.length,
        emptySit: empty.every(el => el.getAttribute('data-a') === 'sit'),
        looks,
        pal: pal ? pal.getAttribute('data-pal') : '',
        pe: pal ? getComputedStyle(pal).pointerEvents : '',
        face: seat && seat.querySelector('.av img') ? seat.querySelector('.av img').getAttribute('src') : '',
        emote: !!document.querySelector('.emote-btn')
      };
    })()`);
    assert(lobby.head.includes('準備 1/1') && lobby.head.includes('1號座') && lobby.head.includes('房主'), 'header is the waiting lobby ' + JSON.stringify(lobby.head));
    assert(lobby.center.includes('1/10') && lobby.center.includes('已就座'), 'centre counts one of ten ' + JSON.stringify(lobby.center));
    assert(lobby.name === 'Dickson' && lobby.color === 'rgb(240, 138, 36)', 'host name is Dickson in orange ' + lobby.color);
    assert(lobby.pills.includes('房主') && lobby.pills.includes('我'), 'seat 1 shows 房主 and 我');
    assert(lobby.empty === 9 && lobby.emptySit, 'seats 2–10 stay empty sit targets');
    assert(lobby.looks.join(',') === '1' && lobby.pal === 'snow' && lobby.pe === 'auto' && lobby.face.includes('/img/av/fox.webp') && lobby.emote, 'only the host face and charm are the editor target ' + JSON.stringify(lobby));
    await fit('lobby 375');
    const lobby375 = await cdp.shot('lobby-look-375');
    console.log('shot', lobby375);

    await setSize(390, 844);
    await sleep(80);
    await fit('lobby 390');
    const lobby390 = await cdp.shot('lobby-look-390');
    console.log('shot', lobby390);

    await setSize(375, 812);
    const face = await tap('.rt .st[data-seat="1"] .av');
    assert(face.a === 'lobbylook' && face.seat === '1' && face.title === '編輯檔案' && face.tabs === '頭像,掛件,入場特效', 'own face opens the existing editor ' + JSON.stringify(face));
    const preview = await evalj(`(() => { const img = document.querySelector('.pe-av .pov'); return { src: img ? img.getAttribute('src') : '', pal: !!document.querySelector('.pe-av .pd-pal') }; })()`);
    assert(preview.src.includes('/img/pd/frostmirror') && preview.pal, 'editor preview keeps the current pendant and charm');
    await fit('editor 375');
    const editor375 = await cdp.shot('lobby-editor-375');
    console.log('shot', editor375);
    await dismiss();

    await setSize(390, 844);
    const charm = await tap('.rt .st[data-seat="1"] .pd-pal');
    assert(charm.a === 'lobbylook' && charm.title === '編輯檔案' && charm.tabs === '頭像,掛件,入場特效', 'own charm opens the same editor ' + JSON.stringify(charm));
    await fit('editor 390');
    const editor390 = await cdp.shot('lobby-editor-390');
    console.log('shot', editor390);
    await dismiss();

    await setSize(375, 812);
    const named = await tap('.rt .st[data-seat="1"] .nm');
    assert(named.a === 'seat' && named.title === '我的座位' && named.title !== '編輯檔案', 'the name still opens the seat card ' + JSON.stringify(named));
    await dismiss();
    const blank = await tap('.rt .st.empty[data-seat="8"] .av-empty');
    assert(blank.a === 'sit' && blank.title !== '編輯檔案', 'an empty seat still claims a chair ' + JSON.stringify(blank));
    await dismiss().catch(() => {});
    for (let i = 0; i < 30 && bots[0].st.mySeat !== 1; i++) {
      if (bots[0].st.mySeat && bots[0].st.mySeat !== 1) await bots[0].act('sit', { seat: 1 });
      await sleep(40);
    }
    assert(bots[0].st.mySeat === 1, 'host is back on seat 1 after the empty-seat tap');
    for (let i = 0; i < 40; i++) {
      const back = await evalj(`((document.querySelector('.rt .st[data-seat="1"] .nm') || {}).textContent || '') === 'Dickson'`).catch(() => false);
      if (back) break;
      await sleep(50);
    }

    await bots[1].emit('join', { code });
    const sat = await bots[1].act('sit', { seat: 2 });
    assert(sat.ok, 'second player sits');
    for (let i = 0; i < 40; i++) {
      const seen = await evalj(`((document.querySelector('.rt .st[data-seat="2"] .nm') || {}).textContent || '') === '乙'`).catch(() => false);
      if (seen) break;
      await sleep(50);
    }
    const otherFace = await tap('.rt .st[data-seat="2"] .av');
    assert(otherFace.a === 'hostrelease' && otherFace.hidden && otherFace.title !== '編輯檔案' && otherFace.title !== '騎士名片' && otherFace.title !== '釋出座位', 'host one tap on another face releases without a card ' + JSON.stringify(otherFace));
    for (let i = 0; i < 40; i++) {
      if (bots[1].st && bots[1].st.mySeat == null && bots[1].st.spectating) break;
      await sleep(40);
    }
    assert(bots[1].st && bots[1].st.mySeat == null && bots[1].st.spectating, 'the tapped player leaves the seat and stays in the room');
    const reseat = await bots[1].act('sit', { seat: 2 });
    assert(reseat.ok, 'the released player sits again');
    for (let i = 0; i < 40; i++) {
      const seen = await evalj(`((document.querySelector('.rt .st[data-seat="2"] .nm') || {}).textContent || '') === '乙'`).catch(() => false);
      if (seen) break;
      await sleep(50);
    }
    const otherCharm = await tap('.rt .st[data-seat="2"] .pd-pal');
    assert(otherCharm.title !== '編輯檔案' && otherCharm.a !== 'lobbylook', 'another charm does not open the editor ' + JSON.stringify(otherCharm));
    await dismiss();
    const onlyMine = await evalj(`[...document.querySelectorAll('[data-a="lobbylook"]')].map(el => (el.closest('.st') || {}).dataset.seat).join(',')`);
    assert(onlyMine === '1', 'the editor target stays on seat 1 ' + onlyMine);

    await bots[2].emit('join', { code });
    await asUser(people[2]);
    const watch = await evalj(`(() => ({
      spec: (document.body.innerText || '').includes('觀戰'),
      looks: document.querySelectorAll('[data-a="lobbylook"]').length,
      mine: !!document.querySelector('.mepill')
    }))()`);
    assert(watch.spec && watch.looks === 0 && !watch.mine, 'a spectator has no editor shortcut ' + JSON.stringify(watch));
    const watchTap = await tap('.rt .st[data-seat="1"] .av');
    assert(watchTap.title !== '編輯檔案' && watchTap.a !== 'lobbylook', 'a spectator tap does not open the editor ' + JSON.stringify(watchTap));
    await dismiss();

    await asUser(people[0]);
    for (let i = 0; i < 40; i++) {
      const ready = await evalj(`((document.querySelector('.rt .st[data-seat="1"] .nm') || {}).textContent || '') === 'Dickson' && !!document.querySelector('[data-a="lobbylook"]')`).catch(() => false);
      if (ready) break;
      await sleep(50);
    }
    const again = await tap('.rt .st[data-seat="1"] .av');
    assert(again.title === '編輯檔案', 'host can open the editor again ' + JSON.stringify(again));
    await evalj(`(() => {
      document.querySelector('.pe-tabs [data-t="avatar"]').click();
      document.querySelector('[data-e="tiger"]').click();
      document.querySelector('.pe-tabs [data-t="pendant"]').click();
      document.querySelector('[data-pd="crown"]').click();
      document.querySelector('.pe-tabs [data-t="fx"]').click();
      document.querySelector('[data-fx="gold"]').click();
      document.querySelector('.pe-save').click();
    })()`);
    let saved = null;
    for (let i = 0; i < 50; i++) {
      saved = await evalj(`(() => {
        const seat = document.querySelector('.rt .st[data-seat="1"]');
        const img = seat && seat.querySelector('.av img');
        const pov = seat && seat.querySelector('img.pov');
        return {
          hidden: document.querySelector('#modal').classList.contains('hidden'),
          src: img ? img.getAttribute('src') : '',
          pov: pov ? pov.getAttribute('src') : '',
          pal: seat && !!seat.querySelector('.pd-pal'),
          fx: seat ? seat.className : ''
        };
      })()`);
      const other = (bots[1].st.seats || []).find(s => s && s.seat === 1);
      if (saved.hidden && saved.src.includes('tiger') && saved.pov.includes('/img/pd/crown') && !saved.pal && other && other.avatar === 'tiger' && other.pendant === 'crown' && other.fx === 'gold') break;
      await sleep(80);
    }
    const other = (bots[1].st.seats || []).find(s => s && s.seat === 1);
    assert(saved.hidden && saved.src.includes('/img/av/tiger.webp') && saved.pov.includes('/img/pd/crown') && !saved.pal, 'save updates the lobby seat without a reload ' + JSON.stringify(saved));
    assert(other && other.avatar === 'tiger' && other.pendant === 'crown' && other.fx === 'gold', 'the other player sees the new look ' + JSON.stringify(other && { avatar: other.avatar, pendant: other.pendant, fx: other.fx }));
    assert(/fx-gold/.test(saved.fx), 'the entrance effect plays on the seat ' + saved.fx);

    const kept = await tap('.rt .st[data-seat="1"] .av');
    assert(kept.title === '編輯檔案', 'face still opens the editor after the first save');
    await evalj(`(() => {
      document.querySelector('.pe-tabs [data-t="pendant"]').click();
      document.querySelector('[data-pd="wolf"]').click();
      document.querySelector('.pe-save').click();
    })()`);
    let wolf = null;
    for (let i = 0; i < 50; i++) {
      wolf = await evalj(`(() => {
        const seat = document.querySelector('.rt .st[data-seat="1"]');
        const img = seat && seat.querySelector('.av img');
        const pov = seat && seat.querySelector('img.pov');
        return { src: img ? img.getAttribute('src') : '', pov: pov ? pov.getAttribute('src') : '', hidden: document.querySelector('#modal').classList.contains('hidden') };
      })()`);
      const seen = (bots[1].st.seats || []).find(s => s && s.seat === 1);
      if (wolf.hidden && wolf.src.includes('tiger') && wolf.pov.includes('/img/pd/wolf') && seen && seen.pendant === 'wolf' && seen.avatar === 'tiger') break;
      await sleep(80);
    }
    const seenWolf = (bots[1].st.seats || []).find(s => s && s.seat === 1);
    assert(wolf.src.includes('/img/av/tiger.webp') && wolf.pov.includes('/img/pd/wolf') && !wolf.pov.includes('crown'), 'a pendant-only save replaces the charm on the same face ' + JSON.stringify(wolf));
    assert(seenWolf && seenWolf.pendant === 'wolf' && seenWolf.avatar === 'tiger', 'the other player sees the pendant change');
    const after = await cdp.shot('lobby-look-after-save-375');
    console.log('shot', after);

    for (let i = 3; i <= 5; i++) {
      await bots[i].emit('join', { code });
      const sit = await bots[i].act('sit', { seat: i });
      assert(sit.ok, 'seat ' + i + ' filled');
    }
    const shrunk = await bots[0].act('capacity', { n: 5 });
    assert(shrunk.ok, 'table shrinks to 5 for the live game');
    for (let i = 0; i < 40 && !(bots[0].st.seated === 5 && bots[0].st.capacity === 5); i++) await sleep(40);
    const started = await bots[0].act('start');
    assert(started.ok, 'game starts ' + JSON.stringify(started));
    for (let i = 0; i < 50; i++) {
      const live = await evalj(`!!document.querySelector('.track') && document.querySelectorAll('[data-a="lobbylook"]').length === 0`).catch(() => false);
      if (live) break;
      await sleep(60);
    }
    const mid = await evalj(`(() => ({
      track: !!document.querySelector('.track'),
      looks: document.querySelectorAll('[data-a="lobbylook"]').length,
      phase: (document.body.innerText || '').includes('第 1 輪') || !!document.querySelector('.phase, .track')
    }))()`);
    assert(mid.track && mid.looks === 0, 'a live game removes the editor target ' + JSON.stringify(mid));
    for (let i = 0; i < 20; i++) {
      const closed = await evalj(`(() => {
        const b = document.querySelector('#sheet #ok');
        if (b && /記住了/.test(b.textContent)) { b.click(); return 'clicked'; }
        return document.querySelector('#modal').classList.contains('hidden') ? 'closed' : 'wait';
      })()`);
      if (closed === 'closed') break;
      await sleep(40);
    }
    const midTap = await tap('.rt .st[data-seat="1"] .av');
    assert(midTap.title !== '編輯檔案' && midTap.a !== 'lobbylook' && midTap.tag !== 'image', 'a mid-game tap on the face does not open the editor ' + JSON.stringify(midTap));
    assert(midTap.a === 'sel' || midTap.a === '' || midTap.a === 'seat', 'the live seat keeps its own action ' + JSON.stringify(midTap));
    await dismiss().catch(() => {});
    const before = (bots[1].st.game.seats || []).find(s => s.seat === 1 || s.name === 'Dickson');
    const put = await fetch(APP + 'api/me', {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + people[0].token, 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Dickson', avatar: 'panda', pendant: 'bow', fx: 'snow' }),
    }).then(r => r.json());
    assert(put.user && put.user.avatar === 'panda', 'the account can still be edited off the table');
    bots[0].s.emit('profile', {});
    await sleep(600);
    const afterGame = (bots[1].st.game.seats || []).find(s => s.name === 'Dickson' || s.avatar === 'tiger' || s.avatar === 'panda');
    const domFace = await evalj(`((document.querySelector('.rt .st[data-seat="1"] .av img') || {}).getAttribute('src') || '')`);
    assert(before && before.avatar === 'tiger' && afterGame && afterGame.avatar === 'tiger' && afterGame.pendant === 'wolf' && afterGame.fx === 'gold', 'a live seat does not take the new look ' + JSON.stringify(afterGame && { avatar: afterGame.avatar, pendant: afterGame.pendant, fx: afterGame.fx }));
    assert(domFace.includes('tiger'), 'the table face stays ' + domFace);

    console.log('LOBBY LOOK PASSED');
    bots.forEach(b => b.s.close());
    stop();
    process.exit(0);
  } catch (e) {
    console.error('FAILED', e);
    try {
      const dump = await cdp.eval(`(document.body.innerText || '').slice(0, 800)`);
      console.error('PAGE', dump);
      await cdp.shot('lobby-look-failed');
    } catch (err) {}
    bots.forEach(b => { try { b.s.close(); } catch (err) {} });
    stop();
    process.exit(1);
  }
})().catch(e => { console.error('FAILED', e); process.exit(1); });
