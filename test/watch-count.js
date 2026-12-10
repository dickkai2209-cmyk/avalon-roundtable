// In-game header shows the live count of connected viewers, not seated players.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 3491;
const CDP = 9519;
const APP = 'http://127.0.0.1:' + PORT + '/';
const DATA = '/tmp/watch-count-' + Date.now();
const OUT = (process.env.OUT || '/workspace/avalon-artifacts');
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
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
const onlineWatchers = (st) => ((st && st.spectators) || []).filter(p => p && p.online === true).length;

(async () => {
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0', GM_EMAIL: '', GM_USER_ID: '', FORCE_LEADER: '0', FORCE_LEADER_TEST: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let chrome;
  const stop = () => { try { chrome && chrome.kill('SIGKILL'); } catch (e) {} try { srv.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', stop);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('server')), 8000);
    srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
  });

  const cast = [
    ['狐狸', 'fox', '#f3d9a4', 'none'],
    ['小鴨', 'duck', '#ffe08a', 'bow'],
    ['熊貓', 'panda', '#ffffff', 'none'],
    ['松鼠', 'squirrel', '#ffcfa6', 'none'],
    ['刺蝟', 'hedgehog', '#bfe3c9', 'none'],
    ['兔子', 'bunny', '#f7c1c8', 'none'],
    ['棕熊', 'bear', '#c8eef0', 'none'],
    ['水獺', 'otter', '#bcd6ff', 'none'],
    ['倉鼠', 'hamster', '#d9c6ff', 'none'],
    ['貓咪', 'cat', '#ffffff', 'holly'],
  ];
  const people = [];
  for (let i = 0; i < cast.length; i++) {
    const [name, avatar, bg, pendant] = cast[i];
    const guestKey = 'wc' + i + Date.now().toString(36);
    const j = await fetch(APP + 'api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey, profile: { name, avatar, bg, fx: 'none', pendant } }) }).then(r => r.json());
    people.push({ ...j, guestKey, name, avatar, bg, pendant });
  }
  const watchers = [];
  for (const [name, avatar] of [['企鵝', 'penguin'], ['柴犬', 'shiba']]) {
    const guestKey = 'wv' + name + Date.now().toString(36);
    const j = await fetch(APP + 'api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey, profile: { name, avatar, bg: '#ffffff', fx: 'none', pendant: 'none' } }) }).then(r => r.json());
    watchers.push({ ...j, guestKey, name, avatar });
  }
  const bots = people.map(p => bot(p.guestKey, p.name));
  await Promise.all(bots.map(b => b.ready));
  const made = await bots[0].emit('create', {});
  for (let i = 0; i < 30 && !(bots[0].st && bots[0].st.code); i++) await sleep(40);
  assert((await bots[0].act('capacity', { n: 10 })).ok, '10 player table');
  const code = made.room;
  for (let i = 1; i < 10; i++) {
    await bots[i].emit('join', { code });
    assert((await bots[i].act('sit', { seat: i + 1 })).ok, 'sit ' + (i + 1));
  }
  assert((await bots[0].act('start')).ok, 'game started');
  for (let i = 0; i < 40 && !(bots[0].st.game && bots[0].st.game.phase === 'team' && bots[0].st.game.n === 10); i++) await sleep(40);
  assert(bots[0].st.game.leaderId === bots[0].st.meId, 'seat 1 is the leader');
  assert(onlineWatchers(bots[0].st) === 0, 'no viewers yet (' + onlineWatchers(bots[0].st) + ')');
  const lady = bots[0].st.game.seats.find(s => s.id === bots[0].st.game.ladyId);
  assert(lady && lady.seat === 10, 'lady wreath starts on seat 10');

  chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP, '--user-data-dir=/tmp/chrome-watch-' + process.pid, '--window-size=420,900', 'about:blank'], { stdio: 'ignore' });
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
  const SAFE = { 375: { top: 50, bottom: 34 }, 390: { top: 47, bottom: 34 } };
  async function setSize(w, h) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    await send('Emulation.setSafeAreaInsetsOverride', { insets: { top: SAFE[w].top, left: 0, bottom: SAFE[w].bottom, right: 0 } });
    await sleep(80);
  }
  async function shot(name) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'));
    const box = await evalj(`(() => { const h = document.querySelector('.topbar').getBoundingClientRect(); return { w: innerWidth, h: Math.ceil(h.bottom) }; })()`);
    const clip = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: box.w, height: box.h, scale: 2 } });
    const crop = name.replace(/\.png$/, '-header.png');
    fs.writeFileSync(path.join(OUT, crop), Buffer.from(clip.data, 'base64'));
    console.log('shot', name, crop);
  }
  async function asUser(person) {
    const profile = JSON.stringify({ name: person.name, avatar: person.avatar, bg: person.bg || '#ffffff', fx: 'none', pendant: person.pendant || 'none' });
    await evalj(`localStorage.setItem('cc.token', ${JSON.stringify(person.token)}); localStorage.setItem('cc.pid', ${JSON.stringify(person.user.id)}); localStorage.setItem('cc.guest', ${JSON.stringify(person.guestKey)}); localStorage.setItem('cc.profile', ${JSON.stringify(profile)}); location.replace(${JSON.stringify(APP + 'r/' + code)})`);
    const ready = await evalj(`new Promise(r => { const t0 = Date.now(); const t = setInterval(() => { const w = document.querySelector('#topWatch'); const seats = document.querySelectorAll('.rt .st').length; if (w && !w.classList.contains('hidden') && seats === 10) { clearInterval(t); r(1); } else if (Date.now() - t0 > 12000) { clearInterval(t); r(0); } }, 50); })`);
    if (!ready) throw new Error('game header missing ' + await evalj(`(document.body.innerText||'').replace(/\\s+/g,' ').slice(0,240)`));
    await evalj(`new Promise(r => { const t0=Date.now(); const t=setInterval(() => { const toast=document.querySelector('#toast'); if (!toast || toast.classList.contains('hidden') || Date.now()-t0>2600) { clearInterval(t); r(1);} }, 40); })`);
    await evalj(`Promise.all([...document.images].filter(i => !i.complete).map(i => new Promise(r => { i.addEventListener('load', r, { once:true }); i.addEventListener('error', r, { once:true }); })))`);
    await evalj(`(() => { const m = document.querySelector('main'); if (m) m.scrollTop = 0; window.scrollTo(0,0); })()`);
  }
  async function measure() {
    return evalj(`(() => {
      const box = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        if (r.width < 0.5 && r.height < 0.5) return null;
        return { t: r.top, b: r.bottom, l: r.left, r: r.right, w: r.width, h: r.height };
      };
      const header = document.querySelector('.topbar');
      const watch = document.querySelector('#topWatch');
      const main = document.querySelector('main');
      const probe = document.createElement('div');
      probe.style.cssText = 'position:absolute;left:-999px;padding-top:env(safe-area-inset-top)';
      document.body.appendChild(probe);
      const safe = parseFloat(getComputedStyle(probe).paddingTop) || 0;
      probe.remove();
      const hit = (el) => {
        if (!el) return '';
        const r = el.getBoundingClientRect();
        const node = document.elementFromPoint(Math.min(innerWidth - 2, Math.max(1, r.left + r.width / 2)), r.top + Math.min(r.height / 2, 14));
        if (!node) return '';
        if (node.closest('#topWatch')) return 'watch';
        const host = node.closest('[data-a], #backBtn, #conn, .top-code');
        if (!host) return String(node.className || node.tagName).slice(0, 40);
        return host.id || host.getAttribute('data-a') || host.className;
      };
      const seats = ['1', '2', '10'].map(n => {
        const s = document.querySelector('.rt .st[data-seat="' + n + '"]');
        const num = document.querySelector('.rt > .no[data-seat="' + n + '"]');
        const pick = (sel) => box(s && s.querySelector(sel));
        const stars = s ? [...s.querySelectorAll('.gstar')].map(box).filter(Boolean) : [];
        return {
          seat: n,
          name: s ? ((s.querySelector('.nm') || {}).textContent || '') : '',
          src: s ? (((s.querySelector('.av img') || {}).getAttribute && s.querySelector('.av img').getAttribute('src')) || '') : '',
          face: pick('.av'), nm: pick('.nm'), crown: pick('.mark.crown'), wreath: pick('.mark.wreath'),
          pendant: pick('.pov'), flag: pick('.pick-flag'), num: box(num), stars,
        };
      });
      const animals = [...document.querySelectorAll('.rt .av img')].map(i => (i.getAttribute('src') || '').replace(/\\?.*$/, ''));
      const cs = watch ? getComputedStyle(watch) : null;
      const pill = watch ? watch.querySelector('.watch-pill') : null;
      const pcs = pill ? getComputedStyle(pill) : null;
      return {
        text: watch ? watch.textContent.replace(/\\s+/g, ' ').trim() : '',
        n: watch ? watch.dataset.n : '',
        hidden: !watch || watch.classList.contains('hidden'),
        label: watch ? (watch.getAttribute('aria-label') || '') : '',
        display: cs ? cs.display : '',
        bg: cs ? cs.backgroundImage : '',
        bgColor: cs ? cs.backgroundColor : '',
        pillBg: pcs ? pcs.backgroundColor : '',
        pillColor: pcs ? pcs.color : '',
        pillRadius: pcs ? pcs.borderRadius : '',
        headerText: (document.querySelector('.topbar').innerText || '').replace(/\\s+/g, ' ').trim(),
        watchClip: watch ? watch.scrollWidth - watch.clientWidth : 99,
        codeClip: (() => { const el = document.querySelector('.top-code'); return el ? el.scrollWidth - el.clientWidth : 99; })(),
        releaseClip: (() => { const el = document.querySelector('[data-a="releaselist"]'); return el ? el.scrollWidth - el.clientWidth : 0; })(),
        releaseText: ((document.querySelector('[data-a="releaselist"]') || {}).textContent || '').trim(),
        group: box(pill),
        iw: innerWidth, ih: innerHeight, safe,
        header: box(header), watch: box(watch), main: box(main),
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        seats, animals: [...new Set(animals)],
        controls: {
          back: box(document.querySelector('#backBtn')),
          code: box(document.querySelector('.top-code')),
          invite: box(document.querySelector('.top-inv')),
          more: box(document.querySelector('.top-more')),
          release: box(document.querySelector('[data-a="releaselist"]')),
          conn: box(document.querySelector('#conn')),
        },
        hits: {
          code: hit(document.querySelector('.top-code')),
          invite: hit(document.querySelector('.top-inv')),
          more: hit(document.querySelector('.top-more')),
          release: hit(document.querySelector('[data-a="releaselist"]')),
          back: hit(document.querySelector('#backBtn')),
        },
        codeText: (document.querySelector('.top-code') || {}).textContent || '',
        roles: document.querySelectorAll('.rt .lbl').length,
        spec: !!document.querySelector('[data-spec="live"]'),
        body: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 400),
      };
    })()`);
  }
  function overlaps(a, b) {
    if (!a || !b) return false;
    return a.l < b.r - 0.5 && a.r > b.l + 0.5 && a.t < b.b - 0.5 && a.b > b.t + 0.5;
  }
  function assertClear(tag, view, opts) {
    assert(view.iw === opts.w, tag + ' width ' + view.iw);
    assert(!view.hidden && view.display === 'flex', tag + ' count is showing');
    assert(view.text === String(opts.n), tag + ' shows only the number (' + view.text + ')');
    assert(!/觀看|人/.test(view.headerText), tag + ' header does not show 觀看 or 人 (' + view.headerText + ')');
    assert(view.n === String(opts.n) && view.label === '觀看人數 ' + opts.n + ' 人', tag + ' count is ' + opts.n);
    assert(view.text !== '10', tag + ' is not the seated count');
    assert(view.bg === 'none' && /rgba\(0,\s*0,\s*0,\s*0\)|transparent/.test(view.bgColor), tag + ' count has no colored band (' + view.bg + ' / ' + view.bgColor + ')');
    assert(/29,\s*35,\s*51/.test(view.pillBg), tag + ' pill is the dark capsule (' + view.pillBg + ')');
    assert(/255,\s*255,\s*255/.test(view.pillColor), tag + ' pill text is white (' + view.pillColor + ')');
    assert(parseFloat(view.pillRadius) >= 10 && view.group.h >= 18 && view.group.h <= 26 && view.group.w <= 64, tag + ' pill stays a compact capsule (' + view.group.w.toFixed(0) + 'x' + view.group.h.toFixed(0) + ')');
    assert(view.header.b - view.safe < 58, tag + ' header stays a single row (' + (view.header.b - view.safe).toFixed(1) + ')');
    assert(!view.overflow, tag + ' does not overflow');
    assert(view.safe + 0.5 >= SAFE[opts.w].top, tag + ' safe area is applied (' + view.safe + ')');
    assert(view.header && view.header.t <= 1, tag + ' header is pinned');
    assert(view.watch && view.group && view.watch.t >= view.safe - 1, tag + ' count is below the notch (' + view.watch.t.toFixed(1) + '/' + view.safe + ')');
    assert(view.group.b <= view.header.b + 1 && view.group.t >= view.safe - 1, tag + ' count stays inside the white bar');
    assert(view.watchClip <= 0 && view.codeClip <= 0, tag + ' count and room code are not truncated (' + view.watchClip + '/' + view.codeClip + ')');
    assert(view.main && view.main.t >= view.header.b - 1, tag + ' table starts below the header (' + view.main.t.toFixed(1) + '/' + view.header.b.toFixed(1) + ')');
    assert(view.codeText === code, tag + ' room code stays');
    assert(view.hits.code === 'copycode' && view.hits.invite === 'invite' && view.hits.more === 'menu' && view.hits.back === 'backBtn', tag + ' header controls stay tappable ' + JSON.stringify(view.hits));
    if (opts.host) {
      assert(view.controls.release && view.hits.release === 'releaselist' && view.releaseText === '釋出座位' && view.releaseClip <= 1, tag + ' 釋出座位 stays whole');
    }
    const rightEdge = opts.host ? view.controls.release.l : view.controls.invite.l;
    const gapLeft = view.group.l - view.controls.code.r;
    const gapRight = rightEdge - view.group.r;
    const gapMid = (view.controls.code.r + rightEdge) / 2;
    const countMid = (view.group.l + view.group.r) / 2;
    assert(gapLeft >= 4 && gapRight >= 4, tag + ' count keeps a clear gap (' + gapLeft.toFixed(1) + 'px / ' + gapRight.toFixed(1) + 'px)');
    assert(Math.abs(countMid - gapMid) <= 6, tag + ' count is centered in the gap (' + countMid.toFixed(1) + '/' + gapMid.toFixed(1) + ')');
    assert(view.codeText.length === 4, tag + ' room code is the 4-character code');
    for (const key of ['back', 'code', 'invite', 'more', 'conn']) {
      const c = view.controls[key];
      assert(c && c.t >= view.safe - 1 && c.b <= view.header.b + 1, tag + ' ' + key + ' stays in the header row');
      assert(!overlaps(c, view.group), tag + ' ' + key + ' does not meet the count');
    }
    if (opts.host) assert(!overlaps(view.controls.release, view.group), tag + ' 釋出座位 does not meet the count');
    assert(view.animals.length >= 8, tag + ' uses mixed animal avatars (' + view.animals.length + ')');
    assert(view.roles === 0, tag + ' hides role labels');
    const parts = ['face', 'nm', 'num', 'crown', 'wreath', 'pendant', 'flag'];
    for (const s of view.seats) {
      assert(s.face && s.nm && s.num, tag + ' seat ' + s.seat + ' has a face, name and number');
      assert(s.face.l >= -1 && s.face.r <= view.iw + 1, tag + ' seat ' + s.seat + ' face stays on screen');
      for (const key of parts) {
        const p = s[key];
        if (!p) continue;
        assert(p.t >= view.header.b - 1, tag + ' seat ' + s.seat + ' ' + key + ' is not under the header (' + p.t.toFixed(1) + '/' + view.header.b.toFixed(1) + ')');
        assert(!overlaps(p, view.header), tag + ' seat ' + s.seat + ' ' + key + ' does not meet the header');
      }
      for (const star of s.stars) {
        assert(star.t >= view.header.b - 1, tag + ' seat ' + s.seat + ' star is not under the header');
      }
    }
  }

  await setSize(375, 812);
  const hostProfile = JSON.stringify({ name: people[0].name, avatar: people[0].avatar, bg: people[0].bg || '#ffffff', fx: 'none', pendant: people[0].pendant || 'none' });
  const hostScript = await send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('cc.token', ${JSON.stringify(people[0].token)}); localStorage.setItem('cc.pid', ${JSON.stringify(people[0].user.id)}); localStorage.setItem('cc.guest', ${JSON.stringify(people[0].guestKey)}); localStorage.setItem('cc.profile', ${JSON.stringify(hostProfile)});` });
  await send('Page.navigate', { url: APP + 'r/' + code });
  const hostReady = await evalj(`new Promise(r => { const t0=Date.now(); const t=setInterval(() => { const w=document.querySelector('#topWatch'); if (w && !w.classList.contains('hidden') && document.querySelectorAll('.rt .st').length===10 && w.dataset.n==='0') { clearInterval(t); r(1);} else if (Date.now()-t0>12000) { clearInterval(t); r(0);} }, 50); })`);
  if (!hostReady) throw new Error('host view missing ' + await evalj(`(document.body.innerText||'').replace(/\\s+/g,' ').slice(0,240)`));
  await evalj(`new Promise(r => { const t0=Date.now(); const t=setInterval(() => { const toast=document.querySelector('#toast'); if (!toast || toast.classList.contains('hidden') || Date.now()-t0>2600) { clearInterval(t); r(1);} }, 40); })`);
  await evalj(`Promise.all([...document.images].filter(i => !i.complete).map(i => new Promise(r => { i.addEventListener('load', r, { once:true }); i.addEventListener('error', r, { once:true }); })))`);
  await evalj(`(() => { const m = document.querySelector('main'); if (m) m.scrollTop = 0; window.scrollTo(0,0); })()`);
  await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: hostScript.identifier });
  let view = await measure();
  assertClear('375 none', view, { w: 375, n: 0, host: true });
  assert(view.seats[0].crown, '375 seat 1 crown is visible');
  assert(view.seats[2].wreath, '375 seat 10 wreath is visible');
  assert(view.seats[1].pendant, '375 seat 2 pendant is visible');
  assert(!view.spec, 'a seated player is not marked as spectating');
  await shot('watch-0-375.png');
  await setSize(390, 844);
  await evalj(`(() => { const m = document.querySelector('main'); if (m) m.scrollTop = 0; })()`);
  await sleep(60);
  view = await measure();
  assertClear('390 none', view, { w: 390, n: 0, host: true });
  assert(view.seats[0].crown && view.seats[2].wreath, '390 keeps the crown and wreath');
  await shot('watch-0-390.png');

  const specs = watchers.map(p => bot(p.guestKey, p.name));
  await Promise.all(specs.map(b => b.ready));
  for (const b of specs) assert((await b.emit('join', { code })).spectating === true, b.name + ' joins as a viewer');
  for (let i = 0; i < 40 && onlineWatchers(bots[0].st) !== 2; i++) await sleep(50);
  assert(onlineWatchers(bots[0].st) === 2, 'server reports 2 connected viewers');
  assert(specs[0].st.spectating && !specs[0].st.game.me && specs[0].st.game.seats.every(s => s.role == null && s.side == null), 'a viewer receives no hidden role');
  const shown = await evalj(`new Promise(r => { const t0=Date.now(); const t=setInterval(() => { const w=document.querySelector('#topWatch'); if (w && w.dataset.n === '2') { clearInterval(t); r(w.textContent.replace(/\\s+/g,' ').trim()); } else if (Date.now()-t0>4000) { clearInterval(t); r(''); } }, 40); })`);
  assert(shown === '2', 'the open table updates to 2 viewers without reload (' + shown + ')');
  await evalj(`['2','10','5'].forEach(n => document.querySelector('.rt .st[data-seat="'+n+'"]').click())`);
  const flagged = await evalj(`new Promise(r => { const t0=Date.now(); const t=setInterval(() => { if (document.querySelectorAll('.pick-flag').length >= 3) { clearInterval(t); r(1);} else if (Date.now()-t0>2000) { clearInterval(t); r(0);} }, 30); })`);
  assert(flagged, 'team flags are on the selected seats');
  await setSize(390, 844);
  await evalj(`(() => { const m = document.querySelector('main'); if (m) m.scrollTop = 0; })()`);
  view = await measure();
  assertClear('390 two', view, { w: 390, n: 2, host: true });
  assert(view.seats[1].flag && view.seats[2].flag, '390 seats 2 and 10 keep their flags');
  await shot('watch-2-390.png');
  await setSize(375, 812);
  await evalj(`(() => { const m = document.querySelector('main'); if (m) m.scrollTop = 0; })()`);
  view = await measure();
  assertClear('375 two', view, { w: 375, n: 2, host: true });
  assert(view.seats[0].crown && view.seats[1].flag && view.seats[2].wreath && view.seats[2].flag, '375 keeps crown, wreath and flags');
  await shot('watch-2-375.png');

  await setSize(375, 812);
  await asUser(watchers[0]);
  view = await measure();
  assertClear('375 spectator', view, { w: 375, n: 2, host: false });
  assert(view.spec && /唔會看到隱藏身分/.test(view.body), 'spectator banner stays');
  assert(!/梅林|刺客|派西維爾|莫甘娜|莫德雷德|奧伯倫|我的身份/.test(view.body), 'spectator header does not leak a role');
  await shot('watch-spec-375.png');
  await setSize(390, 844);
  await evalj(`(() => { const m = document.querySelector('main'); if (m) m.scrollTop = 0; })()`);
  view = await measure();
  assertClear('390 spectator', view, { w: 390, n: 2, host: false });
  assert(view.spec && !/梅林|刺客|派西維爾|莫甘娜|莫德雷德|奧伯倫/.test(view.body), '390 spectator still hides roles');
  await shot('watch-spec-390.png');

  specs[1].s.close();
  const dropped = await evalj(`new Promise(r => { const t0=Date.now(); const t=setInterval(() => { const w=document.querySelector('#topWatch'); if (w && w.dataset.n === '1') { clearInterval(t); r(w.textContent.replace(/\\s+/g,' ').trim()); } else if (Date.now()-t0>4000) { clearInterval(t); r(''); } }, 40); })`);
  assert(dropped === '1', 'leaving drops the count live (' + dropped + ')');
  for (let i = 0; i < 40 && onlineWatchers(bots[0].st) !== 1; i++) await sleep(50);
  assert(onlineWatchers(bots[0].st) === 1, 'server agrees one viewer remains');

  try { ws.close(); } catch (e) {}
  bots.concat(specs).forEach(b => { try { b.s.close(); } catch (e) {} });
  stop();
  console.log('WATCH COUNT TESTS PASSED');
  process.exit(0);
})().catch(e => { console.error('FAILED', e); process.exit(1); });
