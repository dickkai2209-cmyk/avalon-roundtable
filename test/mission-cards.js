// Mission cards: good players see Success and Failure, but cannot play Failure.
// The server rejects a good Failure instead of counting it. Evil can play either.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');
const { canPlayFail } = require('../rules');

const PORT = 3497;
const CDP = 9517;
const APP = 'http://127.0.0.1:' + PORT + '/';
const DATA = '/tmp/mission-cards-' + Date.now();
const OUT = '/opt/cursor/artifacts';
const root = path.join(__dirname, '..');
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

assert(canPlayFail('servant', false) === false && canPlayFail('merlin', false) === false, 'loyal roles cannot play Failure');
assert(canPlayFail('assassin', false) === true && canPlayFail('morgana', false) === true, 'evil roles can play Failure');
assert(canPlayFail('lancelot_good', false) === true, 'good Lancelot may still play Failure while loyal');
assert(canPlayFail('lancelot_evil', true) === false, 'evil Lancelot switched onto the good side cannot play Failure');
assert(canPlayFail('lancelot_good', true) === true, 'good Lancelot switched onto the evil side can play Failure');

const appSrc = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const serverSrc = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const rulesSrc = fs.readFileSync(path.join(root, 'rules.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const pick = appSrc.slice(appSrc.indexOf('function questPickHtml'), appSrc.indexOf('function gameHtml'));
const questCase = serverSrc.slice(serverSrc.indexOf("case 'quest':"), serverSrc.indexOf("case 'swordflip':"));
const norm = rulesSrc.slice(rulesSrc.indexOf('function normalizeQuestPlay'), rulesSrc.indexOf('function resolveQuest'));
assert(html.includes('style.css?v=97') && html.includes('app.js?v=97'), 'style cache stays 97 and app cache is 97');
assert(!html.includes('style.css?v=98') && !html.includes('style.css?v=96') && !html.includes('style.css?v=95') && !html.includes('style.css?v=94') && !html.includes('app.js?v=96') && !html.includes('app.js?v=95') && !html.includes('app.js?v=94') && !html.includes('app.js?v=93') && !html.includes('app.js?v=92') && !html.includes('app.js?v=91') && !html.includes('app.js?v=90'), 'style stays 97 and app caches 95 and 96 are not reused');
assert(pick.includes('q_success.webp') && pick.includes('q_fail.webp'), 'the picker renders both mission cards');
assert(pick.includes('locked') && pick.includes('aria-disabled="true"') && !pick.includes('不可按') && !pick.includes('qlock'), 'a player who cannot fail still sees Failure, locked, with no 不可按 label');
assert(pick.includes('你只能出「成功」'), 'the caption under the cards stays');
assert(!/\sdisabled[\s=>]/.test(pick), 'Failure is not dropped behind a native disabled control');
const questClick = appSrc.slice(appSrc.indexOf("case 'quest': {"), appSrc.indexOf("case 'votego':"));
const lockedReturn = questClick.indexOf("if (!success && (el.getAttribute('aria-disabled') === 'true' || !canFail)) return;");
const playFail = questClick.indexOf("return act('quest', { success, card: success ? 'success' : 'fail' });");
assert(lockedReturn >= 0 && playFail > lockedReturn && !questClick.includes('你只能出') && !appSrc.includes('不可按'), 'anyone who cannot fail, including 不忠僕從, taps Failure with no toast and no card played');
assert(norm.includes("error: '你只能出「成功」'") && !/success\s*=\s*true/.test(norm), 'a Failure the player cannot play is rejected, not rewritten to Success');
assert(questCase.includes('normalizeQuestPlay') && questCase.includes('if (play.error) return play.error') && !/success\s*=\s*true/.test(questCase), 'the server returns that rejection and does not count the card');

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
function pngSize(file) {
  const buf = fs.readFileSync(file);
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

(async () => {
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(OUT, { recursive: true });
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

  const names = ['甲', '乙', '丙', '丁', '戊'];
  const people = [];
  for (let i = 0; i < 5; i++) {
    const guestKey = 'mc' + i + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const j = await fetch(APP + 'api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey, profile: { name: names[i], avatar: 'fox', bg: '#fff', fx: 'spot', pendant: i === 0 ? 'crown' : 'none' } }) }).then(r => r.json());
    people.push({ ...j, guestKey, name: names[i] });
  }
  const bots = people.map(p => bot(p.guestKey, p.name));
  await Promise.all(bots.map(b => b.ready));
  const made = await bots[0].emit('create', {});
  for (let i = 0; i < 30 && !(bots[0].st && bots[0].st.code); i++) await sleep(40);
  if (!(await bots[0].act('capacity', { n: 5 })).ok) throw new Error('capacity');
  for (let i = 1; i < 5; i++) {
    await bots[i].emit('join', { code: made.room });
    if (!(await bots[i].act('sit', { seat: i + 1 })).ok) throw new Error('sit');
  }
  if (!(await bots[0].act('start')).ok) throw new Error('start');
  const gme = () => bots[0].st.game;
  async function until(pred, label) {
    for (let i = 0; i < 80; i++) { if (pred()) return; await sleep(40); }
    throw new Error('timeout ' + label + ' phase=' + (gme() && gme().phase));
  }
  await until(() => bots.every(b => b.st.game && b.st.game.me), 'dealt');
  const good = bots.find(b => b.st.game.me.side === 'good' && !b.st.game.me.canFail);
  const evil = bots.find(b => b.st.game.me.side === 'evil' && b.st.game.me.canFail);
  const otherGood = bots.find(b => b.st.game.me.side === 'good' && b !== good);
  const bystander = bots.find(b => b !== good && b !== evil && b !== otherGood);
  if (!good || !evil || !otherGood || !bystander) throw new Error('deal');
  const person = (b) => people.find(p => p.name === b.name);

  async function propose(team) {
    const leader = bots.find(b => b.st.meId === gme().leaderId);
    const r = await leader.act('propose', { team });
    if (!r.ok) throw new Error('propose ' + JSON.stringify(r));
    await until(() => gme().phase === 'vote', 'vote');
    for (const b of bots) {
      const v = await b.act('vote', { approve: true });
      if (!v.ok && !(v.error && /已經/.test(v.error))) throw new Error('vote ' + JSON.stringify(v));
    }
    await until(() => gme().phase === 'quest', 'quest');
  }
  await propose([good.st.meId, evil.st.meId]);
  assert(gme().team.includes(good.st.meId) && gme().team.includes(evil.st.meId), 'the mission team has one good and one evil player');

  const seq = bystander.st.game && bystander.st.lastEvent && bystander.st.lastEvent.seq;
  const rejected = await good.act('quest', { success: false });
  assert(rejected && rejected.error === '你只能出「成功」' && !rejected.ok, 'server rejects a good Failure (' + JSON.stringify(rejected) + ')');
  await sleep(250);
  assert(good.st.game.me.questSubmitted === false, 'the rejected Failure is not stored for the good player');
  assert(good.st.game.questDone === 0 && evil.st.game.questDone === 0 && bystander.st.game.questDone === 0, 'nobody sees a counted mission card');
  assert(!good.st.game.me.myQuest && !evil.st.game.me.myQuest, 'individual mission ballots stay off the shared view');
  const leaked = JSON.stringify(bystander.st);
  assert(!leaked.includes('你只能出') && !leaked.includes('questVotes'), 'the rejection is not broadcast and ballots stay private');
  assert((bystander.st.lastEvent && bystander.st.lastEvent.seq) === seq, 'rejecting Failure does not publish a game event');
  assert(evil.st.game.me.canFail === true && good.st.game.me.canFail === false, 'only the evil player is allowed to choose Failure');

  chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP, '--user-data-dir=/tmp/chrome-mission-' + Date.now(), '--window-size=420,900', APP], { stdio: 'ignore' });
  let tab;
  for (let i = 0; i < 40 && !tab; i++) { try { tab = JSON.parse(await get('http://127.0.0.1:' + CDP + '/json/list')).find(t => t.type === 'page'); } catch (e) { await sleep(120); } }
  if (!tab) throw new Error('no chrome page');
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  let idn = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } });
  await new Promise(r => ws.addEventListener('open', r));
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++idn; const t = setTimeout(() => rej(new Error(method)), 15000); pending.set(i, v => { clearTimeout(t); res(v); }); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalj = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500)); return r.result.value; };
  await send('Runtime.enable'); await send('Page.enable');
  const SAFE = { 375: { top: 50, bottom: 34 }, 390: { top: 47, bottom: 34 } };
  async function setSize(w, h) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: true });
    const safe = SAFE[w];
    try { await send('Emulation.setSafeAreaInsetsOverride', { insets: { top: safe.top, left: 0, bottom: safe.bottom, right: 0 } }); } catch (e) {}
    await evalj(`(() => {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:absolute;left:-999px;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
      document.body.appendChild(probe);
      const top = parseFloat(getComputedStyle(probe).paddingTop) || 0;
      const bottom = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
      probe.remove();
      let s = document.getElementById('safe-test');
      if (top >= ${safe.top} - 0.5 && bottom >= ${safe.bottom} - 0.5) { if (s) s.textContent = ''; return 'env'; }
      if (!s) { s = document.createElement('style'); s.id = 'safe-test'; document.head.appendChild(s); }
      s.textContent = '.topbar{padding-top:${safe.top}px !important}body{padding-bottom:${safe.bottom}px !important}body:has(.myrole-fab) main{top:calc(53px + ${safe.top}px) !important;bottom:${safe.bottom}px !important}';
      return 'inject';
    })()`);
  }
  async function asUser(b) {
    const p = person(b);
    const profile = JSON.stringify({ name: p.name, avatar: 'fox', bg: '#fff', fx: 'spot', pendant: 'none' });
    await evalj(`localStorage.setItem('cc.token', ${JSON.stringify(p.token)}); localStorage.setItem('cc.pid', ${JSON.stringify(p.user.id)}); localStorage.setItem('cc.guest', ${JSON.stringify(p.guestKey)}); localStorage.setItem('cc.profile', ${JSON.stringify(profile)}); location.replace(${JSON.stringify(APP + '?mc=' + p.user.id + Date.now())})`);
    for (let i = 0; i < 80; i++) {
      const ready = await evalj(`!!document.querySelector('.qpick .qcard.ok') && !!document.querySelector('.qpick .qcard.ng')`).catch(() => false);
      if (ready) return;
      await sleep(150);
    }
    const snap = await evalj(`JSON.stringify({ href: location.href, title: document.title, phase: window.__av && window.__av.S && window.__av.S.game && window.__av.S.game.phase, me: window.__av && window.__av.S && window.__av.S.game && window.__av.S.game.me && window.__av.S.game.me.role, text: (document.body.innerText || '').replace(/\\s+/g, ' ').slice(0, 280) })`).catch(e => String(e));
    throw new Error('no mission cards for ' + p.name + ' ' + snap);
  }
  async function prepare() {
    for (let i = 0; i < 8; i++) {
      const open = await evalj(`(() => { const modal = document.querySelector('#modal'); return !!(modal && !modal.classList.contains('hidden')) || !!document.querySelector('.vote-remind'); })()`).catch(() => false);
      if (!open && i > 0) break;
      await evalj(`(() => {
        const modal = document.querySelector('#modal');
        if (modal && !modal.classList.contains('hidden')) { const b = modal.querySelector('#ok, .btn'); if (b) b.click(); }
        const x = document.querySelector('.vote-remind-x'); if (x) x.click();
        const toast = document.querySelector('#toast'); if (toast) toast.classList.add('hidden');
      })()`);
      await sleep(180);
    }
    await evalj(`(() => {
      const pick = document.querySelector('.qpick');
      if (!pick) return;
      pick.scrollIntoView({ block: 'center', inline: 'nearest' });
    })()`);
    await evalj(`Promise.all([...document.querySelectorAll('.qpick img')].map(img => img.complete && img.naturalWidth ? 1 : new Promise(r => { img.addEventListener('load', () => r(1), { once: true }); img.addEventListener('error', () => r(0), { once: true }); })))`);
    await sleep(40);
  }
  const measure = () => evalj(`(() => {
    const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    const cards = [...document.querySelectorAll('.qpick .qcard')].map(btn => {
      const img = btn.querySelector('img');
      const lock = btn.querySelector('.qlock');
      const cs = getComputedStyle(btn);
      const midX = btn.getBoundingClientRect().left + btn.getBoundingClientRect().width / 2;
      const midY = btn.getBoundingClientRect().top + btn.getBoundingClientRect().height / 2;
      const hit = document.elementFromPoint(midX, midY);
      return {
        v: btn.dataset.v, alt: img && img.alt, src: img && img.getAttribute('src'),
        disabled: !!btn.disabled, aria: btn.getAttribute('aria-disabled'), locked: btn.classList.contains('locked'),
        badge: lock ? lock.textContent : '', cursor: cs.cursor, op: cs.opacity,
        box: box(btn), img: box(img), lock: box(lock),
        loaded: !!(img && img.complete && img.naturalWidth > 0),
        hitInside: !!(hit && btn.contains(hit)),
      };
    });
    let red = null;
    const failImg = document.querySelector('.qcard.ng img');
    if (failImg && failImg.naturalWidth) {
      const c = document.createElement('canvas'); c.width = 24; c.height = 32;
      const x = c.getContext('2d');
      x.drawImage(failImg, 0, 0, 24, 32);
      const d = x.getImageData(0, 0, 24, 32).data;
      red = { r: 0, g: 0, b: 0 };
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] - d[i + 1] > red.r - red.g) red = { r: d[i], g: d[i + 1], b: d[i + 2] };
      }
    }
    const protected = [...document.querySelectorAll('.rt .st .av, .rt .st .nm, .rt > .no, .rt .mark.crown, .rt .mark.wreath, .rt .mark.sword, .rt .pov')].map(box);
    const fab = box(document.querySelector('.myrole-fab'));
    const note = document.querySelector('.qpick-note');
    const pop = document.querySelector('.actpop-card');
    const visible = (document.body.innerText || '').replace(/\\s+/g, ' ');
    return {
      title: document.title || '',
      cards, red, protected, fab, note: note ? note.textContent : '',
      visible,
      popTop: pop ? pop.getBoundingClientRect().top : innerHeight,
      sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth,
      iw: innerWidth, ih: innerHeight,
    };
  })()`);
  function overlaps(a, b) { return a && b && a.l < b.r - 0.5 && a.r > b.l + 0.5 && a.t < b.b - 0.5 && a.b > b.t + 0.5; }
  async function assertCards(tag, canFail) {
    await prepare();
    const m = await measure();
    assert(m.title.includes('HK阿瓦隆'), tag + ' keeps the product name (' + m.title + ')');
    assert(m.cards.length === 2, tag + ' shows two mission cards');
    const ok = m.cards.find(c => c.v === '1');
    const ng = m.cards.find(c => c.v === '0');
    assert(ok && ng, tag + ' has Success and Failure');
    assert(ok.alt === '任務成功' && /q_success/.test(ok.src) && ok.loaded && !ok.locked && ok.aria !== 'true' && !ok.disabled, tag + ' Success card is shown and tappable');
    assert(ng.alt === '任務失敗' && /q_fail/.test(ng.src) && ng.loaded, tag + ' Failure card is shown');
    assert(ok.box.w > 90 && ok.box.h > 120 && ng.box.w > 90 && ng.box.h > 120, tag + ' both cards are large enough to read');
    assert(Number(ok.op) > 0.9 && Number(ng.op) > 0.9, tag + ' neither card is faded out');
    assert(m.red && m.red.r > 120 && m.red.r > m.red.g + 40 && m.red.r > m.red.b + 40, tag + ' Failure art stays the red card (' + JSON.stringify(m.red) + ')');
    for (const c of m.cards) {
      assert(c.box.l >= -1 && c.box.r <= m.iw + 1 && c.box.t >= 0 && c.box.b <= m.ih + 1, tag + ' card stays inside the phone (' + JSON.stringify(c.box) + ')');
      assert(c.hitInside, tag + ' card ' + c.alt + ' is the thing under the finger');
      assert(!m.protected.some(p => p.b <= m.popTop + 1 && overlaps(c.box, p)), tag + ' card does not cover a face, name, seat number, crown, wreath, sword, or pendant that sits above the action popup');
      assert(!overlaps(c.box, m.fab), tag + ' card does not cover the identity button');
    }
    assert(m.sw <= m.cw + 1, tag + ' has no horizontal overflow');
    if (canFail) {
      assert(!ng.locked && ng.aria !== 'true' && !ng.disabled && ng.cursor === 'pointer' && !ng.badge, tag + ' Failure is tappable for evil');
      assert(ok.cursor === 'pointer', tag + ' Success is tappable for evil');
      assert(!m.note, tag + ' evil is not told they can only play Success');
    } else {
      assert(ng.locked && ng.aria === 'true' && !ng.disabled && ng.cursor === 'not-allowed' && !ng.badge && !ng.lock, tag + ' Failure is visible, locked, and has no 不可按 label');
      assert(!/不可按/.test(m.visible), tag + ' does not show 不可按 (' + m.visible.slice(0, 180) + ')');
      assert(ok.cursor === 'pointer' && !ok.locked, tag + ' Success stays tappable for good');
      assert(m.note === '你只能出「成功」', tag + ' explains why Failure cannot be played');
    }
    return m;
  }
  async function shot(name) {
    await prepare();
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(OUT, name);
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    return file;
  }

  try {
    await setSize(375, 812);
    await asUser(good);
    await assertCards('good 375', false);
    const g375 = pngSize(await shot('mission-cards-good-375.png'));
    assert(g375.w === 375 && g375.h === 812, 'good still is 375 CSS pixels (' + g375.w + 'x' + g375.h + ')');
    await setSize(390, 844);
    await assertCards('good 390', false);
    const g390 = pngSize(await shot('mission-cards-good-390.png'));
    assert(g390.w === 390 && g390.h === 844, 'good still is 390 CSS pixels');

    await setSize(375, 812);
    await evalj(`document.querySelector('.qcard.ng').click()`);
    await sleep(300);
    const tapped = await evalj(`(() => { const t = document.querySelector('#toast'); const cards = document.querySelectorAll('.qpick .qcard').length; const sub = !!(window.__av && window.__av.S && window.__av.S.game && window.__av.S.game.me && window.__av.S.game.me.questSubmitted); return { text: t && !t.classList.contains('hidden') ? t.textContent : '', cards, sub, bad: !!(t && t.classList.contains('bad')) }; })()`);
    assert(!tapped.text && !tapped.bad, 'tapping Failure does nothing (' + JSON.stringify(tapped) + ')');
    assert(tapped.cards === 2 && tapped.sub === false && good.st.game.me.questSubmitted === false && good.st.game.questDone === 0, 'the good player is still choosing, and the Failure was not counted');

    await setSize(375, 812);
    await asUser(evil);
    await assertCards('evil 375', true);
    const e375 = pngSize(await shot('mission-cards-evil-375.png'));
    assert(e375.w === 375 && e375.h === 812, 'evil still is 375 CSS pixels');
    await setSize(390, 844);
    await assertCards('evil 390', true);
    const e390 = pngSize(await shot('mission-cards-evil-390.png'));
    assert(e390.w === 390 && e390.h === 844, 'evil still is 390 CSS pixels');

    await setSize(390, 844);
    await prepare();
    await evalj(`document.querySelector('.qcard.ok').click()`);
    await until(() => evil.st.game.me.questSubmitted === true, 'evil played Success');
    assert(evil.st.game.questDone === 1, 'an evil Success is accepted');
    const goodOk = await good.act('quest', { success: true });
    assert(goodOk.ok, 'a good Success is accepted (' + JSON.stringify(goodOk) + ')');
    await until(() => gme().quests[0], 'quest 1 resolved');
    assert(gme().quests[0].success === true && gme().quests[0].fails === 0 && !gme().quests[0].votes, 'quest 1 succeeded with no Failure and no public ballot');

    await until(() => gme().phase === 'team', 'next team');
    await propose([good.st.meId, evil.st.meId, otherGood.st.meId]);
    const again = await otherGood.act('quest', { success: false });
    assert(again && again.error === '你只能出「成功」' && !again.ok, 'a second good player is also rejected');
    await sleep(200);
    assert(otherGood.st.game.me.questSubmitted === false && gme().questDone === 0, 'the second Failure is not counted');
    assert(evil.st.game.me.questSubmitted === false, 'evil has not played the second mission yet');
    for (let i = 0; i < 40; i++) {
      const ready = await evalj(`!!document.querySelector('.qpick .qcard.ng:not(.locked)')`).catch(() => false);
      if (ready) break;
      await sleep(80);
      if (i === 39) throw new Error('evil picker did not return');
    }
    await prepare();
    const beforeFail = await measure();
    assert(beforeFail.cards.some(c => c.v === '0' && !c.locked), 'evil still sees a tappable Failure on the next mission');
    await evalj(`document.querySelector('.qcard.ng').click()`);
    await until(() => evil.st.game.me.questSubmitted === true, 'evil played Failure');
    for (const b of [good, otherGood]) {
      const r = await b.act('quest', { success: true });
      if (!r.ok) throw new Error('good success ' + JSON.stringify(r));
    }
    await until(() => gme().quests[1], 'quest 2 resolved');
    const pubKeys = Object.keys(gme().quests[1]);
    assert(gme().quests[1].success === false && gme().quests[1].fails === 1, 'evil Failure is counted');
    assert(pubKeys.join(',') === 'success,fails,team,sword', 'the public result has no individual ballot (' + pubKeys.join(',') + ')');
    assert(!JSON.stringify(bystander.st).includes('questVotes'), 'another player does not receive the ballot');
    console.log('MISSION CARD TESTS PASSED');
  } finally {
    try { ws.close(); } catch (e) {}
    stop();
    bots.forEach(b => { try { b.s.close(); } catch (e) {} });
  }
})().catch(e => { console.error(e); process.exit(1); });
