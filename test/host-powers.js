// Host powers: one tap on another lobby avatar uses the existing release action.
// Only the host can release a seat or start the game. Own face still edits the profile.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 36110 + (process.pid % 200);
const CDP_PORT = 47110 + (process.pid % 200);
const APP = 'http://127.0.0.1:' + PORT + '/';
const ROOT = path.join(__dirname, '..');
const DATA = '/tmp/av-host-powers-' + process.pid;
const OUT = process.env.OUT || '/opt/cursor/artifacts';
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function until(fn, ms = 8000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await fn()) return; await sleep(40); }
  throw new Error('timeout');
}

const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');
const appSrc = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
assert(html.includes('style.css?v=104') && html.includes('app.js?v=108') && html.includes('review.js?v=4') && html.includes('voice.js?v=5'), 'style cache is 104, app cache is 108, review stays 4, voice stays 5');
assert(!html.includes('app.js?v=107') && !html.includes('app.js?v=105') && !html.includes('app.js?v=95') && !html.includes('app.js?v=94') && !html.includes('style.css?v=103') && !html.includes('style.css?v=98') && !html.includes('style.css?v=97'), 'previous app cache 107 and style cache 103 are not reused');
const relHandler = appSrc.slice(appSrc.indexOf("case 'hostrelease'"), appSrc.indexOf("case 'seat'"));
assert(relHandler.includes("act('release'") && relHandler.includes('!S.isHost') && relHandler.includes('S.game') && relHandler.includes('id === S.meId'), 'avatar tap calls the existing release action and refuses a non-host, a live game, and self');
assert(!relHandler.includes('window.confirm') && !relHandler.includes('openReleaseConfirm'), 'the avatar tap does not add a confirm step');
const lobbyFn = appSrc.slice(appSrc.indexOf('function lobbyHtml'), appSrc.indexOf('function voteAskHtml'));
assert(lobbyFn.includes('hostRelease: !!host') && lobbyFn.includes('data-a="start"'), 'the waiting lobby opts the host into face-release and still shows start');
const gameFn = appSrc.slice(appSrc.indexOf('function gameHtml'), appSrc.indexOf('function floorClock'));
assert(!gameFn.includes('hostRelease'), 'a live table does not turn faces into release targets');
const releaseCase = serverSrc.slice(serverSrc.indexOf("case 'release'"), serverSrc.indexOf("case 'ready'"));
assert(releaseCase.includes('if (!isHost)') && releaseCase.includes('只有房主可以釋出座位'), 'the server release path stays host-only');
const startCase = serverSrc.slice(serverSrc.indexOf("case 'start'"), serverSrc.indexOf("case 'endearly'"));
assert(startCase.includes('if (!isHost)') && startCase.includes('只有房主可以開始'), 'the server start path stays host-only');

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
const hit = (a, b) => a && b && a.l < b.r - 0.5 && a.r > b.l + 0.5 && a.t < b.b - 0.5 && a.b > b.t + 0.5;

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
    ['房主', 'fox', 'none'],
    ['乙', 'panda', 'crown'],
    ['丙', 'cat', 'bow'],
    ['丁', 'tiger', 'none'],
    ['戊', 'wolf', 'none'],
    ['觀戰', 'fox', 'none'],
  ];
  const people = [];
  for (let i = 0; i < specs.length; i++) {
    const [name, avatar, pendant] = specs[i];
    const guestKey = 'hostpow' + i + stamp;
    const j = await fetch(APP + 'api/auth/guest', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ guestKey, profile: { name, avatar, bg: '#fff6ea', fx: 'none', pendant } }),
    }).then(r => r.json());
    if (!j.user) throw new Error('guest ' + name + ' ' + JSON.stringify(j));
    people.push({ ...j, guestKey, name, avatar, pendant });
  }
  const bots = people.map(p => bot(p.guestKey, p.name));
  await Promise.all(bots.map(b => b.ready));
  const host = bots[0], yi = bots[1], bing = bots[2], ding = bots[3], wu = bots[4], watch = bots[5];
  const made = await host.emit('create', {});
  const code = made.room;
  if (!code) throw new Error('no room');
  assert((await host.act('capacity', { n: 5 })).ok, 'host sets 5 seats');
  await until(() => host.st && host.st.capacity === 5 && host.st.mySeat === 1);
  for (const [who, seat] of [[yi, 2], [bing, 3], [ding, 4], [wu, 5]]) {
    await who.emit('join', { code });
    assert((await who.act('sit', { seat })).ok, who.name + ' sits ' + seat);
  }
  await watch.emit('join', { code });
  await until(() => host.st.seated === 5 && yi.st && yi.st.mySeat === 2 && bing.st && bing.st.mySeat === 3 && watch.st && watch.st.spectating);

  const yiId = yi.st.meId;
  const deniedSeat = await bing.act('release', { id: yiId });
  assert(deniedSeat.error && /房主/.test(deniedSeat.error), 'a seated non-host cannot release ' + JSON.stringify(deniedSeat));
  const watchSeat = await watch.act('release', { id: yiId });
  assert(watchSeat.error && /房主/.test(watchSeat.error), 'a spectator cannot release ' + JSON.stringify(watchSeat));
  assert(yi.st.mySeat === 2, 'rejected release leaves the seat occupied');
  const deniedStart = await bing.act('start');
  assert(deniedStart.error && /房主/.test(deniedStart.error) && !deniedStart.ok, 'a non-host cannot start ' + JSON.stringify(deniedStart));
  const watchStart = await watch.act('start');
  assert(watchStart.error && /房主/.test(watchStart.error), 'a spectator cannot start ' + JSON.stringify(watchStart));
  assert(!host.st.game, 'rejected starts leave the room in the lobby');

  const released = await host.act('release', { id: yiId });
  assert(released.ok && !released.error, 'host releases through the same release action the avatar tap uses');
  await until(() => yi.st && yi.st.mySeat == null && yi.st.spectating && host.st.seats.find(s => s.seat === 2 && s.empty));
  assert((await yi.act('sit', { seat: 2 })).ok, 'the freed seat can be sat again before the on-screen check');
  await until(() => host.st.seated === 5 && yi.st.mySeat === 2);
  const early = await host.act('start');
  assert(early.ok, 'host can start a full table ' + JSON.stringify(early));
  await until(() => host.st.game && host.st.game.phase === 'team');
  const midStart = await bing.act('start');
  assert(midStart.error && /房主/.test(midStart.error), 'a non-host still cannot start after the game begins');
  assert((await host.act('abort')).ok, 'return to the lobby for the avatar-tap check');
  await until(() => host.st && !host.st.game && host.st.seated === 5);

  chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/chrome-host-powers-' + process.pid, '--window-size=420,900', APP], { stdio: 'ignore' });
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
      s.textContent = ${JSON.stringify('.topbar{padding-top:' + safe.top + 'px !important}body{padding-bottom:' + safe.bottom + 'px !important}main{padding-bottom:calc(108px + ' + safe.bottom + 'px) !important}.bottombar{padding-bottom:calc(10px + ' + safe.bottom + 'px) !important}')};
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
    const profile = JSON.stringify({ name: person.name, avatar: person.avatar, bg: '#fff6ea', fx: 'none', pendant: person.pendant });
    for (let attempt = 0; attempt < 3; attempt++) {
      const marker = '?pow=' + person.user.id + attempt;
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
      const hitEl = document.elementFromPoint(x, y);
      const action = hitEl && hitEl.closest ? hitEl.closest('[data-a]') : null;
      return { ok: 1, x, y, a: action ? action.getAttribute('data-a') : '', id: action ? (action.getAttribute('data-id') || '') : '', seat: action && action.closest('.st') ? action.closest('.st').dataset.seat : '' };
    })()`);
    if (!info || !info.ok) return info;
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: info.x, y: info.y, button: 'left', clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: info.x, y: info.y, button: 'left', clickCount: 1 });
    await sleep(50);
    const after = await evalj(`(() => {
      const h2 = document.querySelector('#sheet h2');
      const modal = document.querySelector('#modal');
      return { title: h2 ? h2.textContent : '', hidden: !modal || modal.classList.contains('hidden'), confirm: window.__usedConfirm === true };
    })()`);
    return { ...info, ...after };
  }
  async function dismiss() {
    await evalj(`(() => { const m = document.querySelector('#modal'); if (m && !m.classList.contains('hidden')) m.click(); })()`);
    for (let i = 0; i < 30; i++) {
      if (await evalj(`document.querySelector('#modal').classList.contains('hidden')`)) return;
      await sleep(40);
    }
    throw new Error('modal stayed open');
  }
  async function view() {
    return evalj(`(() => {
      const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
      const seats = [...document.querySelectorAll('.rt .st')].map(st => ({
        seat: st.dataset.seat,
        empty: st.classList.contains('empty'),
        name: ((st.querySelector('.nm') || {}).textContent || ''),
        face: box(st.querySelector('.av, .av-empty')),
        nm: box(st.querySelector('.nm')),
        pov: box(st.querySelector('img.pov')),
        rel: st.querySelector('[data-a="hostrelease"]') ? 'hostrelease' : '',
        look: st.querySelector('[data-a="lobbylook"]') ? 'lobbylook' : ''
      }));
      const start = document.querySelector('[data-a="start"]');
      const ready = document.querySelector('[data-a="ready"]');
      const relBtn = document.querySelector('[data-a="releaselist"]');
      const bar = document.querySelector('.topbar');
      return {
        w: document.documentElement.clientWidth,
        h: innerHeight,
        top: box(bar),
        seats,
        start: start ? { text: start.textContent, disabled: !!start.disabled, box: box(start) } : null,
        ready: ready ? ready.textContent : '',
        release: relBtn ? relBtn.textContent : '',
        releaseBox: box(relBtn),
        hostrelease: document.querySelectorAll('[data-a="hostrelease"]').length
      };
    })()`);
  }
  async function top() {
    await evalj(`(() => { window.scrollTo(0,0); const main = document.querySelector('main'); if (main) main.scrollTop = 0; })()`);
    await sleep(40);
  }

  try {
    await setSize(375, 812);
    await asUser(people[0]);
    await evalj(`window.confirm = () => { window.__usedConfirm = true; return false; }; window.__usedConfirm = false;`);
    await until(async () => evalj(`((document.querySelector('.rt .st[data-seat="2"] .nm') || {}).textContent || '') === '乙' && ((document.querySelector('.rt .st[data-seat="1"] .nm') || {}).textContent || '') === '房主'`));
    const own = await tap('.rt .st[data-seat="1"] .av');
    assert(own.a === 'lobbylook' && own.title === '編輯檔案' && own.seat === '1', 'the host face still opens the profile editor ' + JSON.stringify(own));
    assert(host.st.mySeat === 1, 'tapping the host face does not release that seat');
    await dismiss();
    await top();
    const lobby = await view();
    assert(lobby.w === 375 && lobby.release === '釋出座位', 'host header still has 釋出座位 ' + JSON.stringify(lobby.release));
    assert(lobby.start && lobby.start.text.includes('開始遊戲（5/5）') && lobby.start.disabled === false, 'start is enabled for a full table ' + JSON.stringify(lobby.start));
    const face2 = lobby.seats.find(s => s.seat === '2');
    const face1 = lobby.seats.find(s => s.seat === '1');
    assert(face2 && face2.name === '乙' && face2.rel === 'hostrelease' && face2.face && face2.face.w > 40 && face2.nm && face2.nm.h > 8 && face2.pov && face2.pov.w > 8, 'the other face, name and pendant stay readable ' + JSON.stringify(face2));
    assert(face1 && face1.look === 'lobbylook' && face1.rel === '', 'the host face is the editor, not a release target');
    assert(lobby.hostrelease === 4, 'only the other four faces release ' + lobby.hostrelease);
    assert(!hit(lobby.releaseBox, face2.face) && face2.face.t >= lobby.top.b - 1, '釋出座位 and the header do not cover the face');
    const lobby375 = await cdp.shot('host-lobby-375');
    console.log('shot', lobby375);
    await evalj(`document.querySelector('[data-a="start"]').scrollIntoView({ block: 'center' })`);
    await sleep(80);
    const startView = await view();
    assert(startView.start && startView.start.disabled === false && startView.start.box && startView.start.box.t >= 0 && startView.start.box.b <= startView.h + 1, 'the start control is on screen for the host');
    const start375 = await cdp.shot('host-start-375');
    console.log('shot', start375);
    await setSize(390, 844);
    await top();
    await sleep(60);
    const wide = await view();
    assert(wide.w === 390 && wide.start && wide.start.disabled === false && wide.release === '釋出座位', '390 keeps the host start control and 釋出座位');
    const lobby390 = await cdp.shot('host-lobby-390');
    console.log('shot', lobby390);
    await setSize(375, 812);
    await top();

    const once = await tap('.rt .st[data-seat="2"] .av');
    assert(once.a === 'hostrelease' && once.id === yiId && once.hidden && once.title === '' && once.confirm !== true, 'one tap hits release and does not open a confirm card ' + JSON.stringify(once));
    await until(() => yi.st && yi.st.mySeat == null && yi.st.spectating === true && host.st.seats.find(s => s.seat === 2 && s.empty));
    await until(async () => evalj(`document.querySelector('.rt .st[data-seat="2"]').classList.contains('empty')`));
    assert(host.st.mySeat === 1 && bing.st.mySeat === 3, 'the host and the other players stay seated');
    await top();
    const empty = await view();
    const gone = empty.seats.find(s => s.seat === '2');
    assert(gone && gone.empty && gone.name === '空位' && gone.rel === '', 'seat 2 is empty after one tap ' + JSON.stringify(gone));
    assert(empty.start && empty.start.disabled === true && empty.start.text.includes('4/5'), 'start waits until the seat is filled again ' + JSON.stringify(empty.start));
    const unseat375 = await cdp.shot('host-unseat-375');
    console.log('shot', unseat375);
    await setSize(390, 844);
    await sleep(60);
    const unseat390 = await cdp.shot('host-unseat-390');
    console.log('shot', unseat390);

    await setSize(375, 812);
    await asUser(people[2]);
    await evalj(`window.confirm = () => { window.__usedConfirm = true; return false; }; window.__usedConfirm = false;`);
    await until(async () => evalj(`((document.querySelector('.rt .st[data-seat="3"] .nm') || {}).textContent || '') === '丙'`));
    await top();
    const guest = await view();
    assert(guest.release === '' && guest.hostrelease === 0 && !guest.start && /準備/.test(guest.ready), 'a non-host has no release control and no start button ' + JSON.stringify({ release: guest.release, n: guest.hostrelease, ready: guest.ready, start: guest.start }));
    const mine = guest.seats.find(s => s.seat === '3');
    const other = guest.seats.find(s => s.seat === '4');
    assert(mine && mine.look === 'lobbylook' && mine.rel === '', 'a non-host face still opens their own look');
    assert(other && other.name === '丁' && other.rel === '' && other.face && other.nm && other.nm.h > 8, 'another player stays seated with a readable name');
    const non375 = await cdp.shot('host-nonhost-375');
    console.log('shot', non375);
    await setSize(390, 844);
    await sleep(40);
    const non390 = await cdp.shot('host-nonhost-390');
    console.log('shot', non390);
    await setSize(375, 812);
    const guestTap = await tap('.rt .st[data-seat="4"] .av');
    assert(guestTap.a !== 'hostrelease' && guestTap.a !== 'lobbylook', 'a non-host tap on another face is not a release ' + JSON.stringify(guestTap));
    await sleep(200);
    assert(ding.st.mySeat === 4 && wu.st.mySeat === 5 && host.st.mySeat === 1, 'that tap does not free any seat');
    if (!guestTap.hidden) await dismiss();

    assert((await yi.act('sit', { seat: 2 })).ok, '乙 sits the empty seat again');
    await until(() => host.st.seated === 5);
    const started = await host.act('start');
    assert(started.ok, 'host starts again ' + JSON.stringify(started));
    await until(() => host.st.game && host.st.game.phase === 'team');
    const again = await bing.act('start');
    assert(again.error && /房主/.test(again.error), 'non-host start stays rejected');
    const againRel = await bing.act('release', { id: host.st.meId });
    assert(againRel.error && /房主/.test(againRel.error), 'non-host release stays rejected during a game');
    console.log('HOST POWER TESTS PASSED');
    bots.forEach(b => { try { b.s.close(); } catch (e) {} });
    stop();
    process.exit(0);
  } catch (e) {
    console.error('FAILED', e);
    try {
      const dump = await evalj(`(document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 500)`);
      console.error('PAGE', dump);
      await cdp.shot('host-powers-failed');
    } catch (err) {}
    bots.forEach(b => { try { b.s.close(); } catch (err) {} });
    stop();
    process.exit(1);
  }
})().catch(e => { console.error('FAILED', e); process.exit(1); });
