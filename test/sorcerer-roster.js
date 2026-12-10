// 數據統計 and 角色皮膚 include the 術士 pair, counted apart, using the existing art.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 3223;
const APP = 'http://127.0.0.1:' + PORT + '/';
const CDP = 9352;
const OUT = process.env.OUT || '/tmp/av-sorcerer-roster';
const DATA = '/tmp/av-roster-' + process.pid;
fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(DATA, { recursive: true, force: true });
fs.mkdirSync(DATA, { recursive: true });
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }).on('error', reject);
  });
}
class Page {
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
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const file = path.join(OUT, name + '.png');
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
    return file;
  }
}

(async () => {
  process.env.DATA_DIR = DATA;
  process.env.DATABASE_URL = '';
  delete require.cache[require.resolve('../db')];
  const db = require('../db');
  await db.init();
  const user = await db.createGuest({ guestKey: 'roster-guest-' + process.pid, name: '圓桌騎士' });
  const base = { room: 'RSTR', n: 5, reason: 'tasks', startedAt: Date.now() - 2000, endedAt: Date.now() };
  let n = 0;
  async function play(role, side, win) {
    n += 1;
    await db.saveGame({
      ...base, gid: 'roster-' + n, winner: win ? side : (side === 'good' ? 'evil' : 'good'), mvpPid: null, pids: [user.id],
      players: [{ id: user.id, name: user.name, role, side, winsWith: side, seat: 1 }],
    });
  }
  await play('merlin', 'good', true);
  await play('merlin', 'good', true);
  await play('merlin', 'good', false);
  await play('sorcerer_good', 'good', true);
  await play('sorcerer_good', 'good', false);
  await play('sorcerer_evil', 'evil', true);
  await play('sorcerer_evil', 'evil', true);
  await play('sorcerer_evil', 'evil', false);
  await play('unfaithful', 'good', true);
  await db.saveGame({ ...base, gid: 'roster-abort', winner: 'none', mvpPid: null, pids: [user.id], players: [{ id: user.id, name: user.name, role: 'sorcerer_good', side: 'good', winsWith: 'good', seat: 1 }] });
  const token = await db.createSession(user.id);
  await sleep(400);
  const stored = JSON.parse(fs.readFileSync(path.join(DATA, 'db.json'), 'utf8')).stats[user.id];
  assert(stored.played === 9 && stored.won === 6, 'fixture stores nine completed games');
  assert(stored.roles.sorcerer_good.played === 2 && stored.roles.sorcerer_good.won === 1, 'fixture keeps 好人術士 apart');
  assert(stored.roles.sorcerer_evil.played === 3 && stored.roles.sorcerer_evil.won === 2, 'fixture keeps 壞人術士 apart');
  assert(!stored.roles.servant, 'a role that was never played stays absent');

  const srv = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('server')), 8000); srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } }); });
  const chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP, '--user-data-dir=/tmp/chrome-sorcerer-roster', 'about:blank'], { stdio: 'ignore' });
  let page;
  for (let i = 0; i < 40 && !page; i++) { try { page = JSON.parse(await get('http://127.0.0.1:' + CDP + '/json/list')).find(t => t.type === 'page'); } catch { await sleep(150); } }
  if (!page) throw new Error('no chrome');
  const cdp = new Page(page.webSocketDebuggerUrl);
  await cdp.ready();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('cc.token', ${JSON.stringify(token)});` });
  const size = (w, h) => cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
  try {
    await size(375, 812);
    await cdp.send('Page.navigate', { url: APP });
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-v="stats"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    await cdp.eval(`document.querySelector('[data-v="stats"]').click()`);
    const mounted = await cdp.eval(`new Promise(r => { const t = setInterval(() => { const cells = [...document.querySelectorAll('.rstat')]; const good = cells.find(el => el.dataset.role === 'sorcerer_good'); if (cells.length === 14 && good && good.textContent.includes('2 場')) { clearInterval(t); r(cells.length); } }, 40); setTimeout(() => r(0), 8000); })`);
    assert(mounted === 14, '數據統計 shows the full roster (' + mounted + ')');
    await cdp.eval(`Promise.all([...document.querySelectorAll('.rstat img')].map(i => i.decode().catch(() => 0)))`);

    const readStats = `(() => {
      const cells = [...document.querySelectorAll('.rstat')];
      const doc = document.documentElement;
      const camps = document.body.innerText;
      return {
        overflow: doc.scrollWidth > doc.clientWidth + 1,
        sw: doc.scrollWidth, cw: doc.clientWidth,
        camps,
        cells: cells.map(el => {
          const b = el.querySelector('b');
          const img = el.querySelector('img');
          const er = el.getBoundingClientRect();
          const ir = img.getBoundingClientRect();
          return {
            role: el.dataset.role, side: el.classList.contains('good') ? 'good' : 'evil',
            name: b.textContent, line: el.childNodes[el.childNodes.length - 1].textContent.trim(),
            src: img.getAttribute('src'), nw: img.naturalWidth, nh: img.naturalHeight,
            lines: b.getClientRects().length, sw: b.scrollWidth, cw: b.clientWidth,
            w: Math.round(er.width), left: Math.round(er.left), top: Math.round(er.top),
            imgW: Math.round(ir.width), imgH: Math.round(ir.height)
          };
        })
      };
    })()`;

    for (const [w, h, tag] of [[375, 812, '375'], [390, 844, '390']]) {
      await size(w, h);
      await sleep(80);
      await cdp.eval(`document.querySelector('.rstats').scrollIntoView({ block: 'start' }); window.scrollBy(0, -64);`);
      await sleep(40);
      const view = await cdp.eval(readStats);
      assert(!view.overflow, tag + ' stats page does not scroll sideways (' + view.sw + '/' + view.cw + ')');
      assert(view.cells.length === 14, tag + ' stats lists 14 roles');
      const order = view.cells.map(c => c.role).join(',');
      assert(order === 'merlin,percival,servant,unfaithful,assassin,morgana,mordred,oberon,minion,sorcerer_good,sorcerer_evil,pastor,troublemaker,liar', tag + ' roster keeps the old order and appends the pair, then the pastor board (' + order + ')');
      const by = Object.fromEntries(view.cells.map(c => [c.role, c]));
      assert(by.unfaithful.name === '不忠僕從' && by.unfaithful.side === 'good', tag + ' 不忠僕從 stays on the roster');
      assert(by.sorcerer_good.name === '好人術士' && by.sorcerer_good.side === 'good' && by.sorcerer_good.line === '2 場 · 50%', tag + ' 好人術士 shows its own record (' + by.sorcerer_good.line + ')');
      assert(by.sorcerer_evil.name === '壞人術士' && by.sorcerer_evil.side === 'evil' && by.sorcerer_evil.line === '3 場 · 67%', tag + ' 壞人術士 shows its own record (' + by.sorcerer_evil.line + ')');
      assert(by.servant.line === '0 場 · 0%', tag + ' an unplayed role stays at zero');
      assert(by.sorcerer_good.src === '/img/sorcerer_good_t.webp?v=2' && by.sorcerer_evil.src === '/img/sorcerer_evil_t.webp?v=2', tag + ' stats use the body thumbs');
      assert(by.sorcerer_good.nw > 0 && by.sorcerer_evil.nw > 0, tag + ' sorcerer thumbs decoded');
      const widths = new Set(view.cells.map(c => c.w));
      const imgs = new Set(view.cells.map(c => c.imgW + 'x' + c.imgH));
      assert(widths.size === 1 && imgs.size === 1, tag + ' every stat cell is the same size (' + [...widths] + ' / ' + [...imgs] + ')');
      for (const c of view.cells) {
        assert(c.lines === 1 && c.sw <= c.cw + 1, tag + ' 「' + c.name + '」stays one line (' + c.sw + '/' + c.cw + ')');
      }
      const col = (i) => view.cells.filter((_, n) => n % 4 === i);
      for (let i = 0; i < 4; i++) {
        const xs = new Set(col(i).map(c => c.left));
        assert(xs.size === 1, tag + ' column ' + i + ' lines up (' + [...xs] + ')');
      }
      const rowOf = (role) => view.cells.find(c => c.role === role).top;
      assert(rowOf('minion') === rowOf('sorcerer_good') && rowOf('sorcerer_good') === rowOf('sorcerer_evil') && rowOf('sorcerer_evil') === rowOf('pastor'), tag + ' 爪牙, both 術士 and 牧師 share a row');
      assert(rowOf('troublemaker') === rowOf('liar') && rowOf('liar') > rowOf('pastor'), tag + ' 搗蛋鬼 and 騙子 share the following row');
      assert(view.camps.includes('3 勝') && view.camps.includes('2 負') && view.camps.includes('1 負'), tag + ' camp bars include the pair and 不忠僕從');
      const grid = view.cells.find(c => c.role === 'sorcerer_evil');
      const vis = await cdp.eval(`(() => { const el = document.querySelector('[data-role="sorcerer_evil"]'); const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight }; })()`);
      assert(vis.top >= 0 && vis.bottom <= vis.h + 1, tag + ' 壞人術士 is inside the stats viewport');
      await cdp.shot('stats-body-' + tag);
      assert(grid, tag + ' captured stats');
    }

    await size(375, 812);
    await cdp.eval(`document.querySelector('#backBtn').click()`);
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-v="skins"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 4000); })`);
    await cdp.eval(`document.querySelector('[data-v="skins"]').click()`);
    const skinsReady = await cdp.eval(`new Promise(r => { const t = setInterval(() => { const el = document.querySelector('.card[data-role="sorcerer_evil"] .small'); const n = document.querySelectorAll('.card[data-role]').length; if (n === 16 && el && el.textContent.includes('已玩 3')) { clearInterval(t); r(n); } }, 40); setTimeout(() => r(0), 8000); })`);
    assert(skinsReady === 16, '角色皮膚 lists the roster, including both 蘭斯洛特 and the pastor board (' + skinsReady + ')');

    const readSkins = `(() => {
      const cards = [...document.querySelectorAll('.card[data-role]')];
      const doc = document.documentElement;
      return {
        overflow: doc.scrollWidth > doc.clientWidth + 1,
        sw: doc.scrollWidth, cw: doc.clientWidth,
        cards: cards.map(card => {
          const tiles = [...card.querySelectorAll('.skin')];
          const h = card.querySelector('h3').getBoundingClientRect();
          const cr = card.getBoundingClientRect();
          return {
            role: card.dataset.role,
            title: card.querySelector('h3').textContent,
            played: card.querySelector('.small').textContent.trim(),
            left: Math.round(cr.left), width: Math.round(cr.width),
            titleW: Math.round(h.width), titleRight: Math.round(h.right), cardRight: Math.round(cr.right),
            skins: tiles.map(tile => {
              const art = tile.querySelector('.art');
              const bg = art ? getComputedStyle(art).backgroundImage : '';
              return { id: tile.dataset.s, lock: tile.classList.contains('lock'), sel: tile.classList.contains('sel'), bg, w: Math.round(tile.getBoundingClientRect().width) };
            })
          };
        })
      };
    })()`;

    for (const [w, h, tag] of [[375, 812, '375'], [390, 844, '390']]) {
      await size(w, h);
      await sleep(80);
      await cdp.eval(`(() => { const el = document.querySelector('.card[data-role="sorcerer_good"]'); const y = el.getBoundingClientRect().top + window.scrollY - 8; window.scrollTo(0, Math.max(0, y)); })()`);
      await sleep(60);
      const view = await cdp.eval(readSkins);
      assert(!view.overflow, tag + ' skins page does not scroll sideways (' + view.sw + '/' + view.cw + ')');
      const by = Object.fromEntries(view.cards.map(c => [c.role, c]));
      assert(by.unfaithful.title === '不忠僕從', tag + ' 不忠僕從 already has a skin section');
      assert(by.sorcerer_good.title === '好人術士' && by.sorcerer_good.played === '已玩 2 場', tag + ' 好人術士 skin progress is its own count');
      assert(by.sorcerer_evil.title === '壞人術士' && by.sorcerer_evil.played === '已玩 3 場', tag + ' 壞人術士 skin progress is its own count');
      const slots = (c) => c.skins.map(s => s.id).join(',');
      const order = view.cards.map(c => c.role).join(',');
      assert(order === 'merlin,percival,servant,unfaithful,assassin,morgana,mordred,oberon,minion,lancelot_good,lancelot_evil,sorcerer_good,sorcerer_evil,pastor,troublemaker,liar', tag + ' 蘭斯洛特 sits after 爪牙 and ahead of 術士, then the pastor board (' + order + ')');
      assert(slots(by.sorcerer_good) === slots(by.unfaithful) && slots(by.sorcerer_evil) === slots(by.minion) && slots(by.lancelot_good) === slots(by.minion) && slots(by.lancelot_evil) === slots(by.minion), tag + ' 術士 and 蘭斯洛特 slots match the roles without outfit art (' + slots(by.minion) + ')');
      assert(by.pastor.title === '牧師' && by.troublemaker.title === '搗蛋鬼' && by.liar.title === '騙子', tag + ' the pastor board is named on 角色皮膚');
      assert(slots(by.pastor) === 'classic,moon,gold,blood' && slots(by.troublemaker) === slots(by.pastor) && slots(by.liar) === slots(by.pastor), tag + ' 牧師、搗蛋鬼、騙子 omit 經典2 (' + slots(by.pastor) + ')');
      assert(by.pastor.skins[0].bg.includes('/img/pastor.webp') && !by.pastor.skins[0].bg.includes('classic2') && by.pastor.skins.find(s => s.id === 'moon').bg.includes('/img/pastor.webp'), tag + ' 牧師 filter skins use the original card');
      assert(by.troublemaker.skins.find(s => s.id === 'gold').bg.includes('/img/troublemaker.webp?v=1') && by.liar.skins.find(s => s.id === 'blood').bg.includes('/img/liar.webp?v=1'), tag + ' 搗蛋鬼 and 騙子 filter skins use the original card');
      assert(slots(by.minion) === 'classic,classic2,moon,gold,blood', tag + ' filter skins stay 經典 / 經典2 / 月影 / 鎏金 / 血月');
      for (const key of ['merlin', 'assassin', 'sorcerer_good', 'servant', 'lancelot_evil']) {
        const tile = by[key].skins.find(s => s.id === 'classic2');
        assert(tile && !tile.lock && tile.bg.includes('/img/' + key + '_classic2.webp?v=1') && !tile.bg.includes('_t.'), tag + ' ' + key + ' 經典2 is free and uses the new master');
      }
      assert(by.servant.skins.slice(0, 3).map(s => s.id).join(',') === 'classic,classic_male,classic2', tag + ' 忠臣 經典2 follows 經典 · 男');
      const moon = by.merlin.skins.find(s => s.id === 'moon');
      assert(moon && moon.bg.includes('/img/merlin.webp') && !moon.bg.includes('classic2'), tag + ' 月影 still uses the classic portrait');
      assert(by.merlin.skins.some(s => s.id === 'casual') && by.merlin.skins.some(s => s.id === 'festive') && !by.minion.skins.some(s => s.id === 'casual' || s.id === 'festive'), tag + ' outfit slots stay on their current roles');
      for (const key of ['sorcerer_good', 'sorcerer_evil']) {
        const classic = by[key].skins[0];
        assert(classic.sel && !classic.lock && classic.bg.includes('/img/' + key + '.webp') && !classic.bg.includes('_t.'), tag + ' ' + key + ' classic skin uses the existing full art');
        assert(!/https?:\/\/(?!127\.0.0.1|localhost)/.test(classic.bg), tag + ' art stays on this app');
      }
      assert(by.sorcerer_good.skins.find(s => s.id === 'gold').lock && !by.sorcerer_evil.skins.find(s => s.id === 'gold').lock, tag + ' 鎏金 follows each 術士 count');
      const cardW = new Set(view.cards.map(c => c.width));
      const tileW = new Set(view.cards.flatMap(c => c.skins.map(s => s.w)));
      assert(cardW.size === 1 && tileW.size === 1, tag + ' skin cards and tiles share one width (' + [...cardW] + ' / ' + [...tileW] + ')');
      const lefts = new Set(view.cards.map(c => c.left));
      assert(lefts.size === 1, tag + ' skin sections share the left edge');
      const vis = await cdp.eval(`(() => {
        const ids = ['minion', 'sorcerer_good', 'sorcerer_evil'];
        return ids.map(id => { const r = document.querySelector('.card[data-role="' + id + '"]').getBoundingClientRect(); return { id, top: Math.round(r.top), bottom: Math.round(r.bottom), h: innerHeight }; });
      })()`);
      assert(vis[0].top < vis[1].top && vis[1].top < vis[2].top, tag + ' 術士 sections follow 爪牙');
      assert(vis[1].top >= 0 && vis[2].bottom <= vis[2].h + 1, tag + ' both 術士 sections sit inside the viewport ' + JSON.stringify(vis));
      await cdp.shot('skins-body-' + tag);
    }

    await size(375, 812);
    await cdp.eval(`document.querySelector('.card[data-role="sorcerer_good"] .skin[data-s="classic"]').click()`);
    await sleep(150);
    const preview = await cdp.eval(`(() => { const img = document.querySelector('.skinprev img'); const rn = document.querySelector('.skinprev .rn'); return { src: img.getAttribute('src'), text: rn.textContent, nw: img.naturalWidth, nh: img.naturalHeight }; })()`);
    assert(preview.text === '好人術士' && preview.src === '/img/sorcerer_good.webp?v=2' && preview.nw === 864 && preview.nh === 1152, 'preview opens the master-resolution 好人術士 art (' + preview.src + ' ' + preview.nw + 'x' + preview.nh + ')');
    await cdp.shot('skins-body-preview-375');
    console.log('SORCERER ROSTER UI PASSED');
  } finally {
    chrome.kill('SIGKILL');
    srv.kill('SIGKILL');
  }
})().catch(e => { console.error(e); process.exit(1); });
