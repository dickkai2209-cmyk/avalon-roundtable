// Vote, mission, and 湖中仙女 actions open in a fixed card. The player does not
// scroll past the table, and a 10-player table keeps seats 1, 2 and 10 clear.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 3493;
const CDP = 9497;
const APP = 'http://127.0.0.1:' + PORT + '/';
const DATA = '/tmp/action-popup-' + Date.now();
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
  const names = ['甲', '乙', '丙', '丁', '戊', '己', '庚', '辛', '壬', '癸'];
  const people = [];
  for (let i = 0; i < 10; i++) {
    const guestKey = 'ap' + i + Date.now().toString(36);
    const pendant = i === 1 ? 'bow' : 'none';
    const j = await fetch(APP + 'api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey, profile: { name: names[i], avatar: 'fox', bg: '#fff6ea', fx: 'spot', pendant } }) }).then(r => r.json());
    people.push({ ...j, guestKey, name: names[i], pendant });
  }
  const bots = people.map(p => bot(p.guestKey, p.name));
  await Promise.all(bots.map(b => b.ready));
  const made = await bots[0].emit('create', {});
  for (let i = 0; i < 30 && !(bots[0].st && bots[0].st.code); i++) await sleep(40);
  await bots[0].act('capacity', { n: 10 });
  const code = made.room;
  for (let i = 1; i < 10; i++) {
    await bots[i].emit('join', { code });
    if (!(await bots[i].act('sit', { seat: i + 1 })).ok) throw new Error('sit ' + (i + 1));
  }
  if (!(await bots[0].act('start')).ok) throw new Error('start');
  for (let i = 0; i < 40 && !(bots[0].st.game && bots[0].st.game.me); i++) await sleep(40);
  const gme = () => bots[0].st.game;
  async function until(pred, label) {
    for (let i = 0; i < 80; i++) { if (pred()) return; await sleep(40); }
    throw new Error('timeout ' + label + ' ' + (gme() && gme().phase));
  }

  chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP, '--user-data-dir=/tmp/chrome-action-popup-' + Date.now(), '--window-size=420,900', APP], { stdio: 'ignore' });
  let tab;
  for (let i = 0; i < 40 && !tab; i++) { try { tab = JSON.parse(await get('http://127.0.0.1:' + CDP + '/json/list')).find(t => t.type === 'page'); } catch { await sleep(120); } }
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  let idn = 0; const pending = new Map();
  ws.addEventListener('message', ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m.result); pending.delete(m.id); } });
  await new Promise(r => ws.addEventListener('open', r));
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++idn; const t = setTimeout(() => rej(new Error(method)), 15000); pending.set(i, v => { clearTimeout(t); res(v); }); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalj = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails).slice(0, 500)); return r.result.value; };
  await send('Runtime.enable'); await send('Page.enable');
  const SAFE = { 375: { top: 50, bottom: 34 }, 390: { top: 47, bottom: 34 } };
  async function setSize(w, h) {
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    const safe = SAFE[w] || { top: 0, bottom: 0 };
    await send('Emulation.setSafeAreaInsetsOverride', { insets: { top: safe.top, left: 0, bottom: safe.bottom, right: 0 } });
    await sleep(40);
  }
  async function asUser(person) {
    const profile = JSON.stringify({ name: person.name, avatar: 'fox', bg: '#fff6ea', fx: 'spot', pendant: person.pendant || 'none' });
    for (let attempt = 0; attempt < 3; attempt++) {
      for (let i = 0; i < 30; i++) { if (await evalj(`!!document.querySelector('[data-a="create"], .rt')`).catch(() => false)) break; await sleep(100); }
      await evalj(`localStorage.setItem('cc.token', ${JSON.stringify(person.token)}); localStorage.setItem('cc.pid', ${JSON.stringify(person.user.id)}); localStorage.setItem('cc.profile', ${JSON.stringify(profile)}); location.replace(${JSON.stringify(APP + '?ap=' + person.user.id + attempt)})`);
      for (let i = 0; i < 40; i++) { if (await evalj(`!!document.querySelector('.rt')`).catch(() => false)) return; await sleep(120); }
    }
    throw new Error('no table');
  }
  async function quiet() {
    for (let i = 0; i < 8; i++) {
      const open = await evalj(`(() => { const m = document.querySelector('#modal'); return !!m && !m.classList.contains('hidden'); })()`);
      if (!open) return;
      await evalj(`(() => {
        const flip = document.querySelector('#flip');
        if (flip && !flip.classList.contains('on')) { flip.click(); return; }
        const b = document.querySelector('#modal #ok') || document.querySelector('#modal #act-cancel') || document.querySelector('#modal .btn');
        if (b) b.click();
      })()`);
      await sleep(140);
    }
  }
  async function shot(name) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'));
  }
  async function dismissRemind() {
    await evalj(`(() => { const x = document.querySelector('.vote-remind-x'); if (x) x.click(); })()`);
  }
  async function frameTable() {
    await dismissRemind();
    await evalj(`(() => {
      const main = document.querySelector('main');
      const card = document.querySelector('.rt') && document.querySelector('.rt').closest('.card');
      if (main && card) main.scrollTop += card.getBoundingClientRect().top - main.getBoundingClientRect().top;
    })()`);
    await sleep(60);
  }
  const popInfo = () => evalj(`(() => {
    const card = document.querySelector('.actpop-card');
    const main = document.querySelector('main');
    if (!card) return null;
    const r = card.getBoundingClientRect();
    const fixed = getComputedStyle(card).position;
    const btns = [...card.querySelectorAll('button')].map(b => {
      const br = b.getBoundingClientRect();
      return { t: br.top, b: br.bottom, h: br.height, w: br.width, disabled: !!b.disabled, locked: b.classList.contains('locked'), aria: b.getAttribute('aria-disabled'), v: b.getAttribute('data-v'), text: (b.innerText || '').replace(/\\s+/g, ' ') };
    });
    return {
      fixed, t: r.top, b: r.bottom, l: r.left, rgt: r.right, ih: innerHeight, iw: innerWidth,
      scroll: main ? main.scrollTop : 0,
      text: card.innerText.replace(/\\s+/g, ' '),
      btns,
      bad: /不可按/.test(document.body.innerText)
    };
  })()`);
  function assertPop(tag, m, opts = {}) {
    assert(m, tag + ' popup is open');
    assert(m.fixed === 'fixed', tag + ' popup is fixed');
    assert(m.scroll < 30, tag + ' appears without scrolling the table (' + m.scroll + ')');
    assert(m.t >= 40 && m.b <= m.ih - 20 && m.l >= -1 && m.rgt <= m.iw + 1, tag + ' card sits in the viewport (' + Math.round(m.t) + '-' + Math.round(m.b) + ')');
    assert(m.btns.length >= 2 && m.btns.every(b => b.h >= 44 && b.w >= 44 && b.t >= 0 && b.b <= m.ih + 1), tag + ' tap targets are on screen');
    if (!opts.allowLock) assert(!m.bad, tag + ' does not say 不可按');
  }
  async function topSeats(tag) {
    const view = await evalj(`(() => {
      const header = document.querySelector('.topbar').getBoundingClientRect().bottom;
      const pop = document.querySelector('.actpop-card, .sheet:has(.actconf), .lady-resume');
      const pr = pop ? pop.getBoundingClientRect() : null;
      const seats = ['1', '2', '10'].map(n => {
        const s = document.querySelector('.rt .st[data-seat="' + n + '"]');
        const av = s.querySelector('.av');
        const ar = av.getBoundingClientRect();
        const cx = ar.left + ar.width / 2, cy = ar.top + ar.height / 2;
        const hit = document.elementFromPoint(cx, cy);
        const nm = s.querySelector('.nm').getBoundingClientRect();
        const num = document.querySelector('.rt > .no[data-seat="' + n + '"]').getBoundingClientRect();
        const part = (sel) => { const el = s.querySelector(sel); if (!el) return null; const b = el.getBoundingClientRect(); return { t: b.top, b: b.bottom, h: b.height }; };
        return {
          seat: n, faceTop: ar.top, faceBottom: ar.bottom,
          faceHit: !!(hit && (av.contains(hit) || (s.querySelector('.pick-flag') && s.querySelector('.pick-flag').contains(hit)))),
          nameTop: nm.top, nameBottom: nm.bottom, numTop: num.top, numBottom: num.bottom,
          crown: part('.mark.crown'), wreath: part('.mark.wreath'), sword: part('.mark.sword'), pov: part('.pov')
        };
      });
      return { header, popTop: pr ? pr.top : innerHeight, ih: innerHeight, seats };
    })()`);
    for (const s of view.seats) {
      assert(s.faceTop >= view.header - 1, tag + ' seat ' + s.seat + ' face clears the header (' + s.faceTop.toFixed(1) + '/' + view.header.toFixed(1) + ')');
      assert(s.faceBottom <= view.popTop + 1, tag + ' seat ' + s.seat + ' face is not under the popup (' + s.faceBottom.toFixed(1) + '/' + view.popTop.toFixed(1) + ')');
      assert(s.faceHit, tag + ' seat ' + s.seat + ' face is not covered');
      assert(s.nameTop >= view.header - 1 && s.nameBottom <= view.popTop + 1, tag + ' seat ' + s.seat + ' name stays clear');
      assert(s.numTop >= view.header - 1 && s.numBottom <= view.popTop + 1, tag + ' seat ' + s.seat + ' numeral stays clear');
      for (const key of ['crown', 'wreath', 'sword', 'pov']) {
        const box = s[key];
        if (!box || box.h < 2) continue;
        assert(box.t >= view.header - 1 && box.b <= view.popTop + 1, tag + ' seat ' + s.seat + ' ' + key + ' stays clear');
      }
    }
    return view;
  }

  try {
    const g0 = gme();
    const need = g0.teamSizes[g0.round];
    const leader = bots.find(b => b.st.meId === g0.leaderId);
    const evilId = bots.find(b => b.st.game.me && b.st.game.me.canFail).st.meId;
    const goodId = bots.find(b => b.st.game.me && !b.st.game.me.canFail).st.meId;
    const team = [evilId, goodId];
    for (const s of g0.seats) { if (team.length >= need) break; if (!team.includes(s.id)) team.push(s.id); }
    if (!(await leader.act('propose', { team })).ok) throw new Error('propose');
    await until(() => gme().phase === 'vote', 'vote');

    await setSize(375, 812);
    await asUser(people[0]);
    await quiet();
    await dismissRemind();
    await evalj(`document.querySelector('main').scrollTop = 0`);
    await sleep(40);
    let pop = await popInfo();
    assertPop('vote 375', pop);
    assert(pop.btns.filter(b => b.v === '1' || b.v === '0').length === 2 && /贊成/.test(pop.text) && /反對/.test(pop.text), 'vote popup offers 贊成 and 反對');
    await shot('action-vote-375.png');
    await frameTable();
    await topSeats('10p vote 375');
    await shot('action-10p-seats-375.png');

    await setSize(390, 844);
    await evalj(`document.querySelector('main').scrollTop = 0`);
    await sleep(40);
    pop = await popInfo();
    assertPop('vote 390', pop);
    await shot('action-vote-390.png');
    await frameTable();
    await topSeats('10p vote 390');
    await shot('action-10p-seats-390.png');

    for (const b of bots) {
      const r = await b.act('vote', { approve: true });
      if (!r.ok && !(r.error && /已經/.test(r.error))) throw new Error('vote ' + JSON.stringify(r));
    }
    await until(() => gme().phase === 'quest', 'quest');
    const evil = bots.find(b => gme().team.includes(b.st.meId) && b.st.game.me && b.st.game.me.canFail);
    const good = bots.find(b => gme().team.includes(b.st.meId) && b.st.game.me && !b.st.game.me.canFail);
    assert(evil && good, 'the mission has a player who can fail and one who cannot');

    await setSize(375, 812);
    await asUser(people[bots.indexOf(evil)]);
    await quiet();
    await dismissRemind();
    await evalj(`document.querySelector('main').scrollTop = 0`);
    await sleep(40);
    pop = await popInfo();
    assertPop('quest evil 375', pop);
    assert(pop.btns.filter(b => b.v === '1' || b.v === '0').every(b => !b.disabled), 'an evil player can choose success or failure');
    await shot('action-quest-375.png');
    await setSize(390, 844);
    await sleep(40);
    pop = await popInfo();
    assertPop('quest evil 390', pop);
    await shot('action-quest-390.png');

    await setSize(375, 812);
    await asUser(people[bots.indexOf(good)]);
    await quiet();
    await dismissRemind();
    pop = await popInfo();
    assertPop('quest good 375', pop);
    const goodFail = pop.btns.find(b => b.v === '0');
    const goodOk = pop.btns.find(b => b.v === '1');
    assert(goodOk && !goodOk.disabled && !goodOk.locked && goodFail && !goodFail.disabled && goodFail.locked && goodFail.aria === 'true', 'a good player sees both cards and cannot play Failure');
    assert(/你只能出「成功」/.test(pop.text) && !/不可按/.test(pop.text) && !/不可按/.test(goodFail.text || ''), 'the success-only note stays and the fail card has no 不可按 pill');

    for (const b of bots) {
      if (!gme().team.includes(b.st.meId)) continue;
      const r = await b.act('quest', { success: true });
      if (!r.ok && !(r.error && /已經/.test(r.error))) throw new Error('quest ' + JSON.stringify(r));
    }
    await until(() => gme().phase !== 'quest', 'after quest');

    async function playRound() {
      const g = gme();
      const lead = bots.find(b => b.st.meId === g.leaderId);
      const ids = g.seats.slice(0, g.teamSizes[g.round]).map(s => s.id);
      if (!(await lead.act('propose', { team: ids })).ok) throw new Error('propose 2');
      await until(() => gme().phase === 'vote', 'vote 2');
      for (const b of bots) {
        const r = await b.act('vote', { approve: true });
        if (!r.ok && !(r.error && /已經/.test(r.error))) throw new Error('vote 2');
      }
      await until(() => gme().phase === 'quest', 'quest 2');
      for (const b of bots) {
        if (!gme().team.includes(b.st.meId)) continue;
        if (!(await b.act('quest', { success: true })).ok) throw new Error('quest 2');
      }
      await until(() => gme().phase !== 'quest', 'after 2');
    }
    await playRound();
    await until(() => gme().phase === 'lady', 'lady');
    const holder = bots.find(b => b.st.meId === gme().ladyId);
    const target = gme().seats.find(s => s.id !== holder.st.meId && !(gme().ladyUsed || []).includes(s.id));
    await setSize(375, 812);
    await asUser(people[bots.indexOf(holder)]);
    await quiet();
    await frameTable();
    const before = await evalj(`!!document.querySelector('#actconf, .lady-resume, .actpop-card')`);
    assert(!before, 'picking a 湖中仙女 target does not cover the table first');
    await topSeats('10p lady pick 375');
    await evalj(`document.querySelector('[data-a="sel"][data-id="${target.id}"]').click()`);
    for (let i = 0; i < 20 && !(await evalj(`!!document.querySelector('#actconf')`)); i++) await sleep(50);
    const lady = await evalj(`(() => {
      const box = document.querySelector('#actconf');
      const sheet = document.querySelector('.sheet');
      const ok = document.querySelector('#act-ok');
      const br = box.getBoundingClientRect();
      const okr = ok.getBoundingClientRect();
      const main = document.querySelector('main');
      return {
        title: box.querySelector('h2').textContent,
        ok: ok.textContent,
        text: box.innerText,
        top: br.top, bottom: br.bottom, ih: innerHeight, iw: innerWidth,
        okTop: okr.top, okBottom: okr.bottom, okH: okr.height,
        scroll: main.scrollTop,
        sheetBottom: sheet.getBoundingClientRect().bottom
      };
    })()`);
    assert(lady.title === '查驗這位騎士？' && lady.ok === '確認查驗', 'lady confirm copy');
    assert(!/梅林|刺客|忠臣|莫甘娜|派西維爾|爪牙|莫德雷德|奧伯倫|不可按/.test(lady.text), 'lady confirm stays private');
    await shot('action-lady-375.png');
    assert(lady.top >= 0 && lady.okTop >= 0 && lady.okBottom <= lady.ih + 1 && lady.okH >= 44, 'lady confirm is on screen without scrolling ' + JSON.stringify(lady));
    assert(lady.sheetBottom <= lady.ih + 1, 'lady sheet stays inside the phone');
    await setSize(390, 844);
    await sleep(50);
    await shot('action-lady-390.png');
    const clear = await evalj(`(() => {
      const sheet = document.querySelector('.sheet').getBoundingClientRect();
      const header = document.querySelector('.topbar').getBoundingClientRect().bottom;
      return ['1', '2', '10'].map(n => {
        const s = document.querySelector('.rt .st[data-seat="' + n + '"]');
        const face = s.querySelector('.av').getBoundingClientRect();
        const nm = s.querySelector('.nm').getBoundingClientRect();
        return { seat: n, faceTop: face.top, faceBottom: face.bottom, nameBottom: nm.bottom, header, sheetTop: sheet.top };
      });
    })()`);
    for (const s of clear) {
      assert(s.faceTop >= s.header - 1 && s.faceBottom <= s.sheetTop + 1 && s.nameBottom <= s.sheetTop + 1, 'lady sheet does not crop seat ' + s.seat + ' (' + s.faceBottom.toFixed(0) + '/' + s.sheetTop.toFixed(0) + ')');
    }
    await evalj(`document.querySelector('#act-cancel').click()`);
    await sleep(80);
    assert(gme().phase === 'lady' && !(holder.st.game.ladyLog || []).some(l => l.side), 'cancel does not inspect');
    console.log('ACTION POPUP TESTS PASSED');
  } finally {
    try { ws.close(); } catch {}
    stop();
    bots.forEach(b => { try { b.s.close(); } catch {} });
  }
})().catch(e => { console.error(e); process.exit(1); });
