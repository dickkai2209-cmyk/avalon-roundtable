// When the leader has tapped a full team, 是否確認此隊伍？ sits in the middle
// of the phone. 確認 proposes. 再選 only hides it. Other players never see it.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 3537;
const CDP = 9523;
const APP = 'http://127.0.0.1:' + PORT + '/';
const DATA = '/tmp/team-ask-' + Date.now();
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
  const html = fs.readFileSync(path.join(__dirname, '..', 'public/index.html'), 'utf8');
  assert(html.includes('app.js?v=145') && html.includes('style.css?v=123'), 'team ask ships with app 110 and style 106');
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0', GM_EMAIL: '', GM_USER_ID: '', PHASE_NIGHT_MS: '400' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let chrome;
  const stop = () => { try { chrome && chrome.kill('SIGKILL'); } catch {} try { srv.kill('SIGKILL'); } catch {} };
  process.on('exit', stop);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('server')), 8000);
    srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
  });

  async function guests(tag, n) {
    const names = ['甲', '乙', '丙', '丁', '戊', '己', '庚'];
    const people = [];
    for (let i = 0; i < n; i++) {
      const guestKey = tag + i + Date.now().toString(36);
      const j = await fetch(APP + 'api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey, profile: { name: names[i], avatar: 'fox', bg: '#fff6ea', fx: 'spot', pendant: 'none' } }) }).then(r => r.json());
      people.push({ ...j, guestKey, name: names[i] });
    }
    const bots = people.map(p => bot(p.guestKey, p.name));
    await Promise.all(bots.map(b => b.ready));
    return { people, bots };
  }
  async function until(pred, label) {
    for (let i = 0; i < 80; i++) { if (pred()) return; await sleep(40); }
    throw new Error('timeout ' + label);
  }

  const crowd = [];
  const room = await guests('ta', 6);
  crowd.push(...room.bots);
  const bots = room.bots;
  const people = room.people;
  const made = await bots[0].emit('create', {});
  await until(() => bots[0].st && bots[0].st.code, 'room');
  assert((await bots[0].act('capacity', { n: 5 })).ok, 'capacity 5');
  const code = made.room;
  for (let i = 1; i < 5; i++) {
    await bots[i].emit('join', { code });
    if (!(await bots[i].act('sit', { seat: i + 1 })).ok) throw new Error('sit ' + (i + 1));
  }
  await bots[5].emit('join', { code });
  if (!(await bots[0].act('start')).ok) throw new Error('start');
  await until(() => bots[0].st.game && bots[0].st.game.me, 'deal');
  const leaderBot = bots.find(b => b.st.meId === b.st.game.leaderId);
  const otherBot = bots.find(b => b.st.game.me && b.st.meId !== b.st.game.leaderId);
  const leader = people[bots.indexOf(leaderBot)];
  const other = people[bots.indexOf(otherBot)];
  const watcher = people[5];
  const need = leaderBot.st.game.teamSizes[leaderBot.st.game.round];
  assert(need === 2, 'five-player round one needs two');

  chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP, '--user-data-dir=/tmp/chrome-team-ask-' + Date.now(), '--window-size=420,900', APP], { stdio: 'ignore' });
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
    const profile = JSON.stringify({ name: person.name, avatar: 'fox', bg: '#fff6ea', fx: 'spot', pendant: 'none' });
    for (let attempt = 0; attempt < 3; attempt++) {
      for (let i = 0; i < 30; i++) { if (await evalj(`!!document.querySelector('[data-a="create"], .rt')`).catch(() => false)) break; await sleep(100); }
      await evalj(`localStorage.setItem('cc.token', ${JSON.stringify(person.token)}); localStorage.setItem('cc.pid', ${JSON.stringify(person.user.id)}); localStorage.setItem('cc.profile', ${JSON.stringify(profile)}); location.replace(${JSON.stringify(APP + '?ta=' + person.user.id + attempt)})`);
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
      await sleep(150);
    }
  }
  async function shot(name) {
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name), Buffer.from(data, 'base64'));
  }
  async function top() {
    await evalj(`(() => { const m = document.querySelector('main'); if (m) m.scrollTop = 0; })()`);
    await sleep(40);
  }
  const ask = () => evalj(`(() => {
    const wrap = document.querySelector('.actpop-mid');
    const card = document.querySelector('.actpop-team');
    const wood = document.querySelector('.rt .table');
    const main = document.querySelector('main');
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;left:-999px;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';
    document.body.appendChild(probe);
    const safeTop = parseFloat(getComputedStyle(probe).paddingTop) || 0;
    const safeBottom = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
    probe.remove();
    const phase = window.__av && window.__av.S && window.__av.S.game ? window.__av.S.game.phase : '';
    if (!card) return { open: false, scroll: main ? main.scrollTop : 0, text: document.body.innerText, safeTop, safeBottom, proposes: document.querySelectorAll('[data-a="propose"]').length, confirms: window.__confirms || 0, phase, submit: document.body.innerText.includes('提交隊伍') };
    const r = card.getBoundingClientRect();
    const wr = wood ? wood.getBoundingClientRect() : null;
    const st = getComputedStyle(card);
    const btns = [...card.querySelectorAll('button')].map(b => {
      const br = b.getBoundingClientRect();
      return { t: (b.innerText || '').replace(/\\s+/g, ''), top: br.top, bottom: br.bottom, h: br.height, w: br.width };
    });
    const chips = [...card.querySelectorAll('.chip')].map(c => (c.innerText || '').replace(/\\s+/g, ''));
    const seats = [...document.querySelectorAll('.rt .st[data-a="sel"]')].map(s => {
      const av = s.querySelector('.av').getBoundingClientRect();
      const hit = document.elementFromPoint(av.left + av.width / 2, av.top + av.height / 2);
      const onBtn = !!(hit && hit.closest && hit.closest('.actpop-team button'));
      return { seat: s.dataset.seat, through: !!(hit && s.contains(hit)), onBtn, hit: hit ? (hit.className && String(hit.className).slice(0, 40) || hit.tagName) : 'none' };
    });
    const title = card.querySelector('h2').getBoundingClientRect();
    const titleHit = document.elementFromPoint(title.left + title.width / 2, title.top + title.height / 2);
    return {
      open: true, fixed: getComputedStyle(wrap).position, scroll: main ? main.scrollTop : 0,
      t: r.top, b: r.bottom, l: r.left, rgt: r.right, w: r.width, h: r.height,
      cx: r.left + r.width / 2, cy: r.top + r.height / 2,
      ih: innerHeight, iw: innerWidth, safeTop, safeBottom,
      border: st.borderTopColor, bg: st.backgroundColor + ' ' + st.backgroundImage,
      title: (card.querySelector('h2') || {}).textContent || '',
      btns, chips, inTable: !!card.closest('.rt'),
      wood: wr ? { w: wr.width, h: wr.height } : null,
      seats, titleHit: titleHit ? (titleHit.className && String(titleHit.className).slice(0, 48) || titleHit.tagName) : 'none',
      titleThrough: !(titleHit && card.contains(titleHit)),
      cardPe: getComputedStyle(card).pointerEvents,
      proposes: document.querySelectorAll('[data-a="propose"]').length,
      submit: document.body.innerText.includes('提交隊伍'),
      confirms: window.__confirms || 0,
      phase: window.__av.S.game.phase
    };
  })()`);
  function assertAsk(tag, m, safe) {
    assert(m.open, tag + ' confirm is open');
    assert(m.fixed === 'fixed', tag + ' layer is fixed');
    assert(m.scroll < 5, tag + ' is on screen without scrolling (' + m.scroll + ')');
    assert(m.title === '是否確認此隊伍？', tag + ' asks 是否確認此隊伍？ (' + m.title + ')');
    assert(m.btns.map(b => b.t).join(',') === '再選,確認', tag + ' buttons are 再選 and 確認 (' + m.btns.map(b => b.t).join(',') + ')');
    assert(m.btns.every(b => b.h >= 44 && b.w >= 44 && b.top >= m.safeTop - 1 && b.bottom <= m.ih - m.safeBottom + 1), tag + ' buttons sit inside the safe area');
    assert(Math.abs(m.cx - m.iw / 2) <= 4, tag + ' card is horizontally centered (' + m.cx.toFixed(1) + ')');
    const mid = (m.safeTop + (m.ih - m.safeBottom)) / 2;
    assert(Math.abs(m.cy - mid) <= 6, tag + ' card is vertically centered in the safe viewport (' + m.cy.toFixed(1) + '/' + mid.toFixed(1) + ')');
    assert(m.t >= m.safeTop - 1 && m.b <= m.ih - m.safeBottom + 1 && m.l >= 8 && m.rgt <= m.iw - 8, tag + ' card stays inside the safe viewport');
    assert(m.ih - m.b > 80, tag + ' card is not docked on the bottom (' + Math.round(m.ih - m.b) + 'px clear)');
    assert(!m.inTable, tag + ' card is not inside the round table');
    assert(m.wood && m.w > m.wood.w + 40, tag + ' card is wider than the wooden circle');
    assert(m.border === 'rgb(224, 203, 150)', tag + ' uses the gold border (' + m.border + ')');
    assert(/255,\s*250,\s*240|255,\s*255,\s*255/.test(m.bg), tag + ' uses the cream card (' + m.bg + ')');
    assert(m.proposes === 1 && !m.submit, tag + ' has one 確認 and no 提交隊伍 button');
    assert(m.confirms === 0, tag + ' does not call window.confirm');
    assert(m.phase === 'team', tag + ' has not proposed yet');
    assert(m.cardPe === 'none' && m.titleThrough, tag + ' parchment does not take taps (' + m.cardPe + ' / ' + m.titleHit + ')');
    assert(m.seats.length >= need && m.seats.every(s => s.through || s.onBtn), tag + ' seat taps pass through except on the buttons (' + JSON.stringify(m.seats) + ')');
    assert(safe.top === m.safeTop && safe.bottom === m.safeBottom, tag + ' safe area matches the phone');
    return m;
  }

  try {
    await evalj(`window.__confirms = 0; window.confirm = () => { window.__confirms++; return false; }; window.alert = () => { window.__confirms++; };`);
    await setSize(375, 812);
    await asUser(other);
    await quiet();
    await top();
    let view = await ask();
    assert(!view.open && !view.text.includes('是否確認此隊伍') && !view.text.includes('提交隊伍') && view.proposes === 0, 'a non-leader does not see the confirm');
    await shot('team-ask-other-375.png');

    await asUser(watcher);
    await quiet();
    await top();
    view = await ask();
    const spec = await evalj(`!!document.querySelector('[data-spec="live"]')`);
    assert(spec && !view.open && !view.text.includes('是否確認此隊伍') && view.proposes === 0, 'a spectator does not see the confirm');
    await shot('team-ask-spectator-375.png');

    await asUser(leader);
    await quiet();
    await evalj(`window.__confirms = 0; window.confirm = () => { window.__confirms++; return false; }; window.alert = () => { window.__confirms++; };`);
    await top();
    const one = await evalj(`(() => { const el = document.querySelector('.rt .st[data-seat="1"][data-a="sel"]'); if (!el) return 0; el.click(); return 1; })()`);
    assert(one, 'leader can tap the first seat');
    await sleep(80);
    view = await ask();
    assert(!view.open && view.phase === 'team' && !view.text.includes('是否確認此隊伍') && view.proposes === 0, 'one seat does not open the confirm');
    assert(view.text.includes('在圓桌上點選'), 'the short instruction stays');
    await shot('team-ask-partial-375.png');

    const two = await evalj(`(() => { const el = document.querySelector('.rt .st[data-seat="2"][data-a="sel"]'); if (!el) return 0; el.click(); return 1; })()`);
    assert(two, 'leader can tap the second seat');
    await sleep(80);
    view = assertAsk('375', await ask(), SAFE[375]);
    const picked = leaderBot.st.game.seats.filter(s => s.seat === 1 || s.seat === 2);
    for (const p of picked) assert(view.chips.some(c => c.includes(p.seat + '號') && c.includes(p.name)), '375 lists ' + p.seat + '號 ' + p.name);
    await shot('team-ask-full-375.png');

    await setSize(390, 844);
    await top();
    assertAsk('390', await ask(), SAFE[390]);
    await shot('team-ask-full-390.png');

    await setSize(375, 812);
    await top();
    await evalj(`document.querySelector('[data-a="teamhold"]').click()`);
    await sleep(80);
    view = await ask();
    assert(!view.open && view.phase === 'team' && view.confirms === 0, '再選 closes the confirm without proposing');
    const still = await evalj(`document.querySelectorAll('.rt .st.sel').length`);
    assert(still === need, '再選 keeps the selected seats (' + still + ')');
    assert(leaderBot.st.game.phase === 'team', 'the server is still on team selection');

    await evalj(`document.querySelector('.rt .st.sel[data-seat="2"]').click()`);
    await sleep(80);
    view = await ask();
    assert(!view.open && (await evalj(`document.querySelectorAll('.rt .st.sel').length`)) === 1, 'deselecting hides the confirm');
    await evalj(`document.querySelector('.rt .st[data-seat="2"][data-a="sel"]').click()`);
    await sleep(80);
    assertAsk('reopened', await ask(), SAFE[375]);

    await evalj(`document.querySelector('.actpop-team [data-a="propose"]').click()`);
    await until(() => leaderBot.st.game.phase === 'vote', 'vote');
    for (let i = 0; i < 30 && !(await evalj(`!!document.querySelector('[data-a="vote"]')`)); i++) await sleep(50);
    const voted = await evalj(`(() => ({
      ask: !!document.querySelector('.actpop-mid'),
      title: (document.querySelector('#actpop-title') || {}).textContent || '',
      votes: document.querySelectorAll('[data-a="vote"]').length,
      confirms: window.__confirms || 0,
      phase: window.__av.S.game.phase
    }))()`);
    assert(!voted.ask && voted.phase === 'vote' && voted.title === '是否同意此隊伍出任務？' && voted.votes === 2 && voted.confirms === 0, '確認 moves the table to the vote (' + JSON.stringify(voted) + ')');
    const teamSeats = leaderBot.st.game.seats.filter(s => leaderBot.st.game.team.includes(s.id)).map(s => s.seat).sort().join(',');
    assert(teamSeats === '1,2', 'the proposed team is seats 1 and 2 (' + teamSeats + ')');
    await shot('team-ask-vote-375.png');

    const mic = await guests('tm', 5);
    crowd.push(...mic.bots);
    const host = mic.bots[0];
    const micRoom = (await host.emit('create', {})).room;
    await until(() => host.st && host.st.code, 'mic room');
    assert((await host.act('capacity', { n: 5 })).ok, 'mic capacity');
    assert((await host.act('settings', { mic: true })).ok, 'mic on');
    for (let i = 1; i < 5; i++) {
      await mic.bots[i].emit('join', { code: micRoom });
      if (!(await mic.bots[i].act('sit', { seat: i + 1 })).ok) throw new Error('mic sit');
    }
    if (!(await host.act('start')).ok) throw new Error('mic start');
    await until(() => host.st.game && host.st.floor && host.st.floor.status === 'speak', 'speaking');
    const micLeader = mic.bots.find(b => b.st.meId === b.st.game.leaderId);
    await setSize(375, 812);
    await asUser(mic.people[mic.bots.indexOf(micLeader)]);
    await quiet();
    await top();
    const speaking = await ask();
    const selectable = await evalj(`document.querySelectorAll('.rt .st[data-a="sel"]').length`);
    assert(host.st.floor.status === 'speak' && !speaking.open && selectable === 0 && !speaking.text.includes('是否確認此隊伍'), 'speaking does not show the confirm');
    await shot('team-ask-speaking-375.png');
    for (let n = 0; n < 12 && !(host.st.floor && host.st.floor.status === 'select'); n++) {
      const f = host.st.floor;
      if (!f || !f.speaker) break;
      const who = mic.bots.find(c => c.st && c.st.meId === f.speaker) || host;
      await who.act('floor', { op: 'end', token: f.token });
      await until(() => host.st.floor && (host.st.floor.status === 'select' || host.st.floor.token !== f.token), 'next speaker');
    }
    assert(host.st.floor.status === 'select', 'the floor opens selection');
    for (let i = 0; i < 40 && !(await evalj(`!!document.querySelector('.pick-team')`)); i++) await sleep(50);
    await evalj(`document.querySelector('.rt .st[data-seat="1"][data-a="sel"]').click()`);
    await sleep(60);
    assert(!(await ask()).open, 'mic selection stays quiet until the team is full');
    await evalj(`document.querySelector('.rt .st[data-seat="2"][data-a="sel"]').click()`);
    await sleep(80);
    assertAsk('mic', await ask(), SAFE[375]);
    await shot('team-ask-mic-375.png');
    console.log('TEAM ASK TESTS PASSED');
  } finally {
    try { ws.close(); } catch {}
    stop();
    crowd.forEach(b => { try { b.s.close(); } catch {} });
  }
})().catch(e => { console.error(e); process.exit(1); });
