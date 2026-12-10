// Share-stats card: printed-camp counts and most-drawn role from stored games.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 3467;
const CDP_PORT = 9347;
const APP = 'http://127.0.0.1:' + PORT + '/';
const DATA = '/tmp/av-share-stats-' + Date.now();
const ART = '/opt/cursor/artifacts';
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(ART, { recursive: true });
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }).on('error', reject);
  });
}
function loadShareFns() {
  const src = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const start = src.indexOf('// share-stats-camp\n');
  const end = src.indexOf('// share-stats-camp-end');
  if (start < 0 || end < 0) throw new Error('share stats helpers missing');
  const ROLE = {
    merlin: { side: 'good', n: '梅林' }, percival: { side: 'good', n: '派西維爾' }, servant: { side: 'good', n: '亞瑟的忠臣' },
    unfaithful: { side: 'good', n: '不忠僕從' }, lancelot_good: { side: 'good', n: '蘭斯洛特（正）' },
    sorcerer_good: { side: 'good', n: '術士' }, assassin: { side: 'evil', n: '刺客' }, morgana: { side: 'evil', n: '莫甘娜' },
    mordred: { side: 'evil', n: '莫德雷德' }, oberon: { side: 'evil', n: '奧伯倫' }, minion: { side: 'evil', n: '莫德雷德的爪牙' },
    lancelot_evil: { side: 'evil', n: '蘭斯洛特（邪）' }, sorcerer_evil: { side: 'evil', n: '術士' },
    knight: { side: 'good', n: '騎士' },
  };
  const RN = {
    merlin: '梅林', percival: '派西維爾', servant: '忠臣', unfaithful: '不忠僕從', lancelot_good: '蘭斯洛特（正）',
    sorcerer_good: '術士', assassin: '刺客', morgana: '莫甘娜', mordred: '莫德雷德', oberon: '奧伯倫', minion: '爪牙',
    lancelot_evil: '蘭斯洛特（邪）', sorcerer_evil: '術士',
  };
  return new Function('ROLE', 'RN', src.slice(start, end) + '\nreturn { campPlayed, topDrawnRole, topWinRateRole, shareRoleName, SHARE_ROLE_ORDER };')(ROLE, RN);
}

class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
    this.ws.addEventListener('message', ev => { const msg = JSON.parse(ev.data); if (msg.id && this.pending.has(msg.id)) { const p = this.pending.get(msg.id); this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); } }); }
  ready() { return new Promise(r => this.ws.addEventListener('open', r, { once: true })); }
  send(method, params = {}, timeout = 20000) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error('timeout ' + method)); }, timeout);
      this.pending.set(id, { resolve: v => { clearTimeout(t); resolve(v); }, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails).slice(0, 900));
    return r.result && r.result.value;
  }
  async shot(name, clip) {
    const { data } = await this.send('Page.captureScreenshot', clip ? { format: 'png', clip } : { format: 'png' });
    const p = path.join(ART, name + '.png');
    fs.writeFileSync(p, Buffer.from(data, 'base64'));
    return p;
  }
}

(async () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
  const dbSrc = fs.readFileSync(path.join(__dirname, '../db.js'), 'utf8');
  assert(html.includes('style.css?v=104') && html.includes('app.js?v=108'), 'style cache is 104 and app cache is 108');
  assert(!html.includes('style.css?v=103') && !html.includes('style.css?v=98') && !html.includes('style.css?v=97') && !html.includes('style.css?v=96') && !html.includes('style.css?v=95') && !html.includes('style.css?v=94') && !html.includes('style.css?v=93') && !html.includes('app.js?v=107') && !html.includes('app.js?v=105') && !html.includes('app.js?v=95') && !html.includes('app.js?v=94') && !html.includes('app.js?v=93') && !html.includes('app.js?v=92') && !html.includes('app.js?v=91') && !html.includes('app.js?v=90') && !html.includes('app.js?v=89'), 'style 103 and app 107 are not reused');
  assert(app.includes('好人場數') && app.includes('壞人場數') && app.includes('抽得最多的角色') && app.includes('勝率最高的角色'), 'the share card names both camps, the most-drawn role, and the highest win rate');
  assert(!app.includes('胜率'), 'the win-rate label stays in Traditional Chinese');
  assert(app.includes('const rateRole = !r ? topWinRateRole'), 'the win-rate column is only painted on the 我的戰績 card');
  assert(!app.includes('坏人') && !app.includes('场数') && !app.includes('怀人'), 'camp labels stay in Traditional Chinese');
  assert(app.includes('總場數') && app.includes("['勝率'") && app.includes("['MVP'"), 'the original three tiles stay');
  assert(app.includes('Amigosparty · Teddy Design Limited') && app.includes('一齊嚟玩阿瓦隆！'), 'credits and the short invite line stay');
  assert(app.includes('const drawRole = !r ? topDrawnRole'), 'camp rows are only added on the 我的戰績 card');
  const cmp = dbSrc.slice(dbSrc.indexOf('function cmpBoard'), dbSrc.indexOf('function publicBoardRow'));
  assert(cmp && !cmp.includes('campPlayed') && !cmp.includes('topDrawn'), 'ranking order is untouched');

  const fns = loadShareFns();
  assert(fns.shareRoleName('servant') === '忠臣' && fns.shareRoleName('minion') === '爪牙', 'share names use the short Traditional Chinese role names');
  assert(JSON.stringify(fns.campPlayed(null)) === JSON.stringify({ good: 0, evil: 0 }), 'empty stats are zero, not invented');
  assert(fns.topDrawnRole({}) === null && fns.topDrawnRole({ merlin: { played: 0, won: 0 } }) === null, 'no dealt role hides the most-drawn row');
  const known = fns.campPlayed({ merlin: { played: 2, won: 1 }, not_a_role: { played: 9, won: 9 }, assassin: { played: 1, won: 0 } });
  assert(known.good === 2 && known.evil === 1, 'unknown role keys are not counted as either camp');
  const ignored = fns.topDrawnRole({ not_a_role: { played: 9 }, assassin: { played: 1, at: 5 }, merlin: { played: 1 } });
  assert(ignored.role === 'assassin' && ignored.played === 1, 'a tie with a known time picks the more recent role');
  const ordered = fns.topDrawnRole({ assassin: { played: 4, won: 1 }, merlin: { played: 4, won: 2 } });
  assert(ordered.role === 'merlin' && ordered.tied === 2, 'a tie with no times uses the fixed role order, 梅林 before 刺客');
  const sameTime = fns.topDrawnRole({ morgana: { played: 3, at: 500 }, percival: { played: 3, at: 500 } });
  assert(sameTime.role === 'percival', 'an equal end time still uses the fixed role order');
  const recent = fns.topDrawnRole({ percival: { played: 3, at: 100 }, morgana: { played: 3, at: 900 } });
  assert(recent.role === 'morgana', 'the most recent tied role wins when both have end times');
  const lance = fns.campPlayed({ lancelot_good: { played: 2, won: 2 } });
  assert(lance.good === 2 && lance.evil === 0, 'lancelot_good counts as 好人 even if that game ended on the other side');
  assert(fns.SHARE_ROLE_ORDER.includes('unfaithful') && fns.SHARE_ROLE_ORDER.includes('sorcerer_good') && fns.SHARE_ROLE_ORDER.includes('sorcerer_evil'), 'share order includes 不忠僕從 and both 術士');
  assert(fns.topWinRateRole(null) === null && fns.topWinRateRole({}) === null, 'no roles means no win-rate role');
  assert(fns.topWinRateRole({ merlin: { played: 0, won: 0 } }) === null, 'zero games is not a win rate');
  assert(fns.topWinRateRole({ merlin: { played: 3 } }) === null && fns.topWinRateRole({ merlin: { played: 3, won: null } }) === null, 'a missing win count is not invented');
  assert(fns.topWinRateRole({ not_a_role: { played: 4, won: 4 }, merlin: { played: 0, won: 1 } }) === null, 'a key with no side is skipped');
  const twoThirds = fns.topWinRateRole({ sorcerer_evil: { played: 3, won: 2 }, servant: { played: 2, won: 1 } });
  assert(twoThirds.role === 'sorcerer_evil' && twoThirds.won === 2 && twoThirds.played === 3, '2/3 beats 1/2, and a bad sorcerer is eligible');
  const fewer = fns.topWinRateRole({ assassin: { played: 3, won: 2, at: 1 }, merlin: { played: 5, won: 3, at: 9 } });
  assert(fewer.role === 'assassin', 'the higher exact rate wins even with fewer games');
  const moreGames = fns.topWinRateRole({ percival: { played: 2, won: 1, at: 9 }, morgana: { played: 4, won: 2, at: 1 } });
  assert(moreGames.role === 'morgana', 'equal rates pick the role with more games before the later time');
  const laterRate = fns.topWinRateRole({ percival: { played: 2, won: 1, at: 100 }, morgana: { played: 2, won: 1, at: 900 } });
  assert(laterRate.role === 'morgana', 'equal rate and games pick the later at');
  const orderRate = fns.topWinRateRole({ assassin: { played: 2, won: 1, at: 500 }, merlin: { played: 2, won: 1, at: 500 } });
  assert(orderRate.role === 'merlin', 'equal rate, games, and time use SHARE_ROLE_ORDER');
  const unknownOrder = fns.topWinRateRole({ knight: { played: 2, won: 1, at: 5 }, merlin: { played: 2, won: 1, at: 5 } });
  assert(unknownOrder.role === 'merlin', 'a key missing from SHARE_ROLE_ORDER loses the last tie-break');
  const uf = fns.topWinRateRole({ unfaithful: { played: 1, won: 1 }, merlin: { played: 4, won: 2 } });
  assert(uf.role === 'unfaithful', '不忠僕從 is eligible and 1/1 beats 1/2');
  const sg = fns.topWinRateRole({ sorcerer_good: { played: 2, won: 2 }, assassin: { played: 5, won: 1 } });
  assert(sg.role === 'sorcerer_good', 'a good sorcerer is eligible');
  const lances = fns.topWinRateRole({ lancelot_good: { played: 1, won: 1 }, lancelot_evil: { played: 3, won: 1 } });
  assert(lances.role === 'lancelot_good', 'both Lancelots are eligible and the higher rate wins');
  const sameBoth = { merlin: { played: 4, won: 4, at: 3 }, servant: { played: 2, won: 1, at: 2 } };
  assert(fns.topDrawnRole(sameBoth).role === 'merlin' && fns.topWinRateRole(sameBoth).role === 'merlin', 'one role can be both most-drawn and highest win rate');

  process.env.DATA_DIR = DATA;
  process.env.DATABASE_URL = '';
  delete require.cache[require.resolve('../db')];
  const db = require('../db');
  await db.init();
  const user = await db.createGuest({ guestKey: 'simsharestats01', name: 'Dickson', avatar: 'fox', bg: '#fff7ea', pendant: 'none' });
  const token = await db.createSession(user.id);
  let clock = Date.UTC(2026, 0, 1);
  let seq = 0;
  async function play(who, role, side, win, mvp) {
    seq += 1;
    clock += 3600000;
    const endedAt = clock;
    await db.saveGame({
      gid: 'ss' + seq,
      room: 'SS01',
      startedAt: endedAt - 1000,
      endedAt,
      n: 5,
      winner: win ? side : (side === 'good' ? 'evil' : 'good'),
      reason: 'test',
      players: [{ id: 'seat', name: who.name, avatar: 'fox', role, side, seat: 1 }],
      pids: [who.id],
      mvpPid: mvp ? who.id : null,
    });
    return endedAt;
  }
  const plan = [
    ['merlin', 'good', true, true],
    ['merlin', 'good', true, false],
    ['merlin', 'good', true, false],
    ['merlin', 'good', false, false],
    ['merlin', 'good', false, false],
    ['percival', 'good', true, true],
    ['percival', 'good', false, false],
    ['servant', 'good', true, false],
    ['servant', 'good', false, false],
    ['servant', 'good', false, false],
    ['assassin', 'evil', true, true],
    ['assassin', 'evil', true, false],
    ['assassin', 'evil', false, false],
    ['morgana', 'evil', true, false],
    ['morgana', 'evil', false, false],
    ['minion', 'evil', false, false],
  ];
  let merlinAt = 0;
  for (const [role, side, win, mvp] of plan) {
    const at = await play(user, role, side, win, mvp);
    if (role === 'merlin') merlinAt = at;
  }
  const earlyBefore = (await db.getStats(user.id)).played;
  await db.saveGame({
    gid: 'ss-early', room: 'SS01', startedAt: clock, endedAt: clock + 10, n: 5, winner: 'none', reason: 'abort',
    players: [{ id: 'seat', name: 'Dickson', avatar: 'fox', role: 'oberon', side: 'evil', seat: 1 }],
    pids: [user.id], mvpPid: null,
  });
  const st = await db.getStats(user.id);
  assert(st.played === 16 && st.won === 8 && st.mvp === 3, 'sixteen counted games, eight wins, three MVPs (early end is not counted)');
  assert(earlyBefore === 16, 'the early game did not increment the counted total');
  assert(st.roles.merlin.played === 5 && st.roles.merlin.at === merlinAt, 'merlin keeps the dealt count and the latest merlin end time');
  assert(!st.roles.oberon, 'an early game does not create a role count');
  const camps = fns.campPlayed(st.roles);
  assert(camps.good === 10 && camps.evil === 6, 'printed camps are 10 好人 and 6 壞人');
  const top = fns.topDrawnRole(st.roles);
  assert(top.role === 'merlin' && top.played === 5, 'merlin is the most-drawn role');
  const rate = fns.topWinRateRole(st.roles);
  assert(rate.role === 'assassin' && rate.won === 2 && rate.played === 3, 'assassin 2/3 is the highest exact win rate, ahead of merlin 3/5');
  assert(rate.role !== top.role, 'most-drawn and highest win rate are different roles on this card');

  delete st.roles.merlin.at;
  const restored = await db.getStats(user.id);
  assert(restored.roles.merlin.at === merlinAt && restored.roles.merlin.played === 5, 'a missing end time is restored from stored games without changing the count');
  restored.roles.ghost = { played: 4, won: 1 };
  const ghost = await db.getStats(user.id);
  assert(ghost.roles.ghost.played === 4 && !(Number(ghost.roles.ghost.at) > 0), 'a role with no stored game is not given an invented time');
  delete ghost.roles.ghost;

  const switched = await db.createGuest({ guestKey: 'simsharelance01', name: 'Lance' });
  await play(switched, 'lancelot_good', 'evil', true, false);
  const ls = await db.getStats(switched.id);
  assert(ls.roles.lancelot_good.played === 1 && !ls.roles.lancelot_evil, 'a switched good Lancelot is still stored as lancelot_good');
  assert(fns.campPlayed(ls.roles).good === 1 && fns.campPlayed(ls.roles).evil === 0, 'that game counts as 好人 because the printed role is good');

  const tied = await db.createGuest({ guestKey: 'simsharetie01', name: 'Tie' });
  await play(tied, 'percival', 'good', true, false);
  await play(tied, 'percival', 'good', false, false);
  await play(tied, 'morgana', 'evil', true, false);
  const morganaAt = await play(tied, 'morgana', 'evil', false, false);
  const ts = await db.getStats(tied.id);
  assert(fns.topDrawnRole(ts.roles).role === 'morgana' && ts.roles.morgana.at === morganaAt, 'equal counts pick the role dealt in the later game');

  const same = await db.createGuest({ guestKey: 'simsharesame01', name: 'Same' });
  const sameToken = await db.createSession(same.id);
  await play(same, 'merlin', 'good', true, false);
  await play(same, 'merlin', 'good', true, false);
  await play(same, 'merlin', 'good', true, false);
  await play(same, 'servant', 'good', true, false);
  await play(same, 'servant', 'good', false, false);
  const sameStats = await db.getStats(same.id);
  assert(fns.topDrawnRole(sameStats.roles).role === 'merlin' && fns.topWinRateRole(sameStats.roles).role === 'merlin', 'stored games can make one role both most-drawn and highest win rate');

  db.flush();

  const srv = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('server')), 8000);
    srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
  });
  const chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/chrome-share-stats', 'about:blank'], { stdio: 'ignore' });
  let page;
  for (let i = 0; i < 40 && !page; i++) {
    try { page = JSON.parse(await get('http://127.0.0.1:' + CDP_PORT + '/json/list')).find(t => t.type === 'page'); } catch (e) { await sleep(150); }
  }
  if (!page) throw new Error('no chrome page');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.ready();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  const setSize = (w, h) => cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });

  try {
    await setSize(375, 812);
    await cdp.send('Page.navigate', { url: APP });
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-a="profile"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    await cdp.eval(`localStorage.setItem('cc.token', ${JSON.stringify(token)}); localStorage.setItem('cc.guest', 'simsharestats01'); localStorage.setItem('cc.pid', ${JSON.stringify(user.id)}); localStorage.setItem('cc.profile', JSON.stringify({ name:'Dickson', avatar:'fox', bg:'#fff7ea', fx:'spot', pendant:'none' }));`);
    await cdp.send('Page.navigate', { url: APP });
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { const el = document.querySelector('[data-a="go"][data-v="stats"]'); if (el && document.body.innerText.includes('Dickson')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    const home = await cdp.eval(`document.body.innerText.includes('16 場') && document.body.innerText.includes('50%')`);
    assert(home, 'the profile line still shows 16 場 and 50%');
    await cdp.eval(`document.querySelector('[data-a="go"][data-v="stats"]').click()`);
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-a="storystats"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    await cdp.eval(`document.querySelector('[data-a="storystats"]').click()`);
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { const i = document.querySelector('#sheet img'); if (i && i.complete && i.naturalWidth === 1080 && i.naturalHeight === 1920) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    const sheet = await cdp.eval(`(() => {
      const img = document.querySelector('#sheet img');
      const sheet = document.querySelector('#sheet');
      const ir = img.getBoundingClientRect();
      const sr = sheet.getBoundingClientRect();
      const labels = [...document.querySelectorAll('#sheet button')].map(b => b.textContent.replace(/\\s+/g, ''));
      return {
        title: document.querySelector('#sheet h2').textContent,
        imgW: ir.width, imgH: ir.height, sheetW: sr.width,
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
        labels,
        natural: [img.naturalWidth, img.naturalHeight],
      };
    })()`);
    assert(sheet.title === '分享到 IG / Threads', 'the sheet title stays 分享到 IG / Threads');
    assert(sheet.natural[0] === 1080 && sheet.natural[1] === 1920, 'the exported story image stays 1080×1920');
    assert(sheet.imgW <= sheet.sheetW - 8 && sheet.imgW > 120, 'the preview fits inside the sheet');
    assert(!sheet.overflow, 'the share sheet does not widen the page');
    assert(sheet.labels.some(t => t.includes('Instagram限時動態')) && sheet.labels.some(t => t.includes('Threads')) && sheet.labels.some(t => t.includes('儲存圖片')) && sheet.labels.some(t => t.includes('關閉')), 'share actions stay on the sheet');

    const pixels = await cdp.eval(`(async () => {
      const c = await window.__av.makeStory(null);
      const x = c.getContext('2d');
      const has = (x0, y0, w, h, rgb, tol) => {
        const d = x.getImageData(x0, y0, w, h).data;
        for (let i = 0; i < d.length; i += 16) {
          if (Math.abs(d[i] - rgb[0]) <= tol && Math.abs(d[i + 1] - rgb[1]) <= tol && Math.abs(d[i + 2] - rgb[2]) <= tol) return true;
        }
        return false;
      };
      const pure = (y, x0, x1) => {
        const d = x.getImageData(x0, y, x1 - x0, 1).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] > 250 && d[i + 1] > 250 && d[i + 2] > 250) n++;
        return n / (d.length / 4);
      };
      return {
        w: c.width, h: c.height,
        mvp: has(710, 990, 290, 110, [210, 154, 0], 40),
        good: has(90, 1150, 420, 100, [47, 111, 232], 24),
        evil: has(560, 1150, 420, 100, [226, 58, 82], 24),
        leftInk: has(230, 1340, 250, 90, [31, 38, 51], 22),
        rightInk: has(710, 1340, 250, 90, [31, 38, 51], 22),
        leftStat: has(230, 1410, 220, 55, [47, 111, 232], 30),
        rightStat: has(710, 1410, 240, 55, [226, 58, 82], 30),
        split: pure(1389, 534, 546),
        gap: pure(1560, 80, 1000),
        qr: pure(1626, 160, 270),
      };
    })()`);
    assert(pixels.w === 1080 && pixels.h === 1920, 'canvas size stays 1080×1920');
    assert(pixels.mvp && pixels.good && pixels.evil && pixels.leftInk && pixels.rightInk, 'MVP, 好人, 壞人, and both role names are painted (' + JSON.stringify(pixels) + ')');
    assert(pixels.leftStat && pixels.rightStat, 'the left count stays blue and the right win rate stays red (' + JSON.stringify(pixels) + ')');
    assert(pixels.split < 0.4, 'the two role cards leave a gap instead of one full-width tile (' + pixels.split + ')');
    assert(pixels.gap < 0.35, 'the gap above the footer is not a white tile (' + pixels.gap + ')');
    assert(pixels.qr > 0.7, 'the QR pad is still in the footer (' + pixels.qr + ')');

    const full = await cdp.eval(`(async () => { const c = await window.__av.makeStory(null); return c.toDataURL('image/png').split(',')[1]; })()`);
    fs.writeFileSync('/tmp/story-card-full.png', Buffer.from(full, 'base64'));

    async function cardStill(w, name) {
      await cdp.eval(`(() => {
        const src = document.querySelector('#sheet img').src;
        let host = document.getElementById('cardhost');
        if (!host) { host = document.createElement('div'); host.id = 'cardhost'; document.body.appendChild(host); }
        host.style.cssText = 'position:fixed;left:0;top:0;z-index:80;background:#efe9ff;width:${w}px';
        host.innerHTML = '<img id="cardshot" alt="" style="width:${w}px;height:auto;display:block">';
        const img = host.querySelector('img');
        img.src = src;
      })()`);
      await cdp.eval(`new Promise(r => { const i = document.getElementById('cardshot'); if (i.complete && i.naturalWidth) r(1); else i.onload = () => r(1); })`);
      const box = await cdp.eval(`(() => { const r = document.getElementById('cardshot').getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
      assert(Math.abs(box.w - w) < 2 && box.h > box.w * 1.7 && box.h < box.w * 1.85, name + ' card is a 9:16 image at ' + w + ' CSS px');
      await cdp.shot(name, { x: box.x, y: box.y, width: box.w, height: box.h, scale: 1 });
      await cdp.eval(`document.getElementById('cardhost').remove()`);
    }

    for (const [w, h, tag] of [[375, 812, '375'], [390, 844, '390']]) {
      await setSize(w, h);
      await sleep(120);
      await cdp.eval(`document.querySelector('#sheet').scrollTop = 0`);
      const fit = await cdp.eval(`(() => {
        const img = document.querySelector('#sheet img');
        const ir = img.getBoundingClientRect();
        return { top: ir.top, bottom: ir.bottom, ih: innerHeight, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
      })()`);
      assert(fit.sw <= fit.cw + 1, tag + ' share sheet has no horizontal overflow');
      assert(fit.top >= 0 && fit.bottom <= fit.ih + 1, tag + ' share preview is fully visible (' + JSON.stringify(fit) + ')');
      await cdp.shot('share-sheet-' + tag);
      await cardStill(w, 'story-card-' + tag);
    }
    fs.copyFileSync(path.join(ART, 'share-sheet-375.png'), path.join(ART, 'share-winrate-sheet-375.png'));
    fs.copyFileSync(path.join(ART, 'story-card-375.png'), path.join(ART, 'share-winrate-card-375.png'));
    fs.copyFileSync('/tmp/story-card-full.png', path.join(ART, 'share-winrate-card-full.png'));

    await setSize(375, 812);
    await cdp.eval(`localStorage.setItem('cc.token', ${JSON.stringify(sameToken)}); localStorage.setItem('cc.guest', 'simsharesame01'); localStorage.setItem('cc.pid', ${JSON.stringify(same.id)}); localStorage.setItem('cc.profile', JSON.stringify({ name:'Same', avatar:'fox', bg:'#fff7ea', fx:'spot', pendant:'none' }));`);
    await cdp.send('Page.navigate', { url: APP });
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { const el = document.querySelector('[data-a="go"][data-v="stats"]'); if (el && document.body.innerText.includes('Same')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    await cdp.eval(`document.querySelector('[data-a="go"][data-v="stats"]').click()`);
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-a="storystats"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    await cdp.eval(`document.querySelector('[data-a="storystats"]').click()`);
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { const i = document.querySelector('#sheet img'); if (i && i.complete && i.naturalWidth === 1080 && i.naturalHeight === 1920) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    const samePixels = await cdp.eval(`(async () => {
      const c = await window.__av.makeStory(null);
      const x = c.getContext('2d');
      const has = (x0, y0, w, h, rgb, tol) => {
        const d = x.getImageData(x0, y0, w, h).data;
        for (let i = 0; i < d.length; i += 16) {
          if (Math.abs(d[i] - rgb[0]) <= tol && Math.abs(d[i + 1] - rgb[1]) <= tol && Math.abs(d[i + 2] - rgb[2]) <= tol) return true;
        }
        return false;
      };
      return {
        left: has(230, 1340, 250, 90, [31, 38, 51], 22),
        right: has(710, 1340, 250, 90, [31, 38, 51], 22),
        leftBlue: has(230, 1410, 220, 55, [47, 111, 232], 30),
        rightBlue: has(710, 1410, 240, 55, [47, 111, 232], 30),
      };
    })()`);
    assert(samePixels.left && samePixels.right && samePixels.leftBlue && samePixels.rightBlue, 'the same role is painted in both columns (' + JSON.stringify(samePixels) + ')');
    await cdp.shot('share-winrate-same-sheet-375');
    await cardStill(375, 'share-winrate-same-375');
    console.log('SHARE STATS TESTS PASSED');
  } finally {
    srv.kill('SIGKILL');
    chrome.kill('SIGKILL');
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
}).finally(() => setTimeout(() => process.exit(process.exitCode || 0), 40));
