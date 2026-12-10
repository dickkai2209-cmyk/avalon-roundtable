// Rules sections page vertically. Scrolling down advances a page; scrolling up returns.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 37000 + (process.pid % 800);
const CDP_PORT = 47000 + (process.pid % 800);
const APP = 'http://127.0.0.1:' + PORT + '/';
const ROOT = path.join(__dirname, '..');
const DATA = '/tmp/av-rules-' + process.pid;
const OUT = process.env.OUT || '/tmp/av-rules-shots-' + process.pid;
const ART = (process.env.OUT || '/workspace/avalon-artifacts');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(ART, { recursive: true });
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }).on('error', reject);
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
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails).slice(0, 800));
    return r.result && r.result.value;
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(data, 'base64');
    fs.writeFileSync(path.join(OUT, name + '.png'), buf);
    fs.writeFileSync(path.join(ART, name + '.png'), buf);
    return path.join(ART, name + '.png');
  }
}

(async () => {
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0', KEEPALIVE: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const chrome = spawn('google-chrome', [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/chrome-rules-' + process.pid, 'about:blank',
  ], { stdio: 'ignore' });
  const stop = () => { try { srv.kill('SIGKILL'); } catch (e) {} try { chrome.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', stop);
  try {
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('server')), 8000);
      srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
    });
    let page;
    for (let i = 0; i < 40 && !page; i++) {
      try { page = JSON.parse(await get('http://127.0.0.1:' + CDP_PORT + '/json/list')).find(t => t.type === 'page'); } catch { await sleep(150); }
    }
    if (!page) throw new Error('no chrome page');
    const cdp = new CDP(page.webSocketDebuggerUrl);
    await cdp.ready();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    try { await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 }); } catch (e) {}
    const setSize = (w, h) => cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    let safeArea = false;
    try {
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, left: 0, bottom: 34, right: 0 } });
      safeArea = true;
    } catch (e) { console.log('safe-area override unavailable: ' + e.message); }

    const openRules = async () => {
      await cdp.send('Page.navigate', { url: APP });
      const ready = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-a="go"][data-v="rules"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
      assert(ready === 1, 'home is ready');
      await cdp.eval(`document.querySelector('[data-a="go"][data-v="rules"]').click()`);
      const shown = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('.rules-pager') && document.querySelector('.rules table')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
      assert(shown === 1, 'rules pager is mounted');
      await sleep(80);
    };
    const table = () => cdp.eval(`(() => {
      const tb = document.querySelector('.rules-page[data-tab="overview"] table');
      const rows = [...tb.rows].map(r => [...r.cells].map(c => c.textContent.trim()));
      const box = tb.getBoundingClientRect();
      const shell = document.querySelector('.rules-shell').getBoundingClientRect();
      const bar = document.querySelector('.topbar').getBoundingClientRect();
      const doc = document.documentElement;
      const pages = [...document.querySelectorAll('.rules-page')];
      const pager = document.querySelector('.rules-pager');
      const ph = pager.clientHeight;
      return {
        rows,
        table: { l: box.left, r: box.right, t: box.top, b: box.bottom, w: box.width },
        shell: { t: shell.top, b: shell.bottom, l: shell.left, r: shell.right, w: shell.width },
        bar: { b: bar.bottom, t: bar.top },
        sw: doc.scrollWidth, cw: doc.clientWidth, ih: innerHeight, iw: innerWidth,
        bodyOverflow: getComputedStyle(document.body).overflowY,
        pages: pages.length,
        pageH: pages.map(p => Math.round(p.getBoundingClientRect().height)),
        ph,
        docTop: document.scrollingElement.scrollTop,
        tab: document.querySelector('.rules-shell .tabs button.sel')?.textContent || '',
      };
    })()`);
    const ORDER = ['overview', 'sides', 'knows', 'round', 'quest', 'win', 'tips', 'ext'];
    const rooms = () => cdp.eval(`(() => [...document.querySelectorAll('.rules-page')].map(p => ({ tab: p.dataset.tab, max: Math.round(p.scrollHeight - p.clientHeight), top: Math.round(p.scrollTop) })))()`);
    const pointer = () => cdp.eval(`(() => { const r = document.querySelector('.rules-pager').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(220, r.height * 0.42)), h: Math.round(r.height) }; })()`);
    const wheel = async (dy) => {
      const pt = await cdp.eval(`(() => { const r = document.querySelector('.rules-pager').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(180, r.height / 2) }; })()`);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: pt.x, y: pt.y, deltaX: 0, deltaY: dy });
    };
    const settled = (tab, ms = 2200) => cdp.eval(`new Promise(r => {
      const want = ${JSON.stringify(tab)};
      const t0 = Date.now();
      const tick = () => {
        const pager = document.querySelector('.rules-pager');
        if (!pager) return r({ ok: false, why: 'missing' });
        const pr = pager.getBoundingClientRect();
        const pages = [...document.querySelectorAll('.rules-page')];
        const rows = pages.map(p => ({ tab: p.dataset.tab, top: Math.round(p.getBoundingClientRect().top - pr.top) }));
        const hit = rows.find(p => Math.abs(p.top) <= 2);
        const mid = innerHeight / 2;
        const vis = pages.find(p => { const b = p.getBoundingClientRect(); return b.top < mid && b.bottom > mid; });
        const track = document.querySelector('.rules-track');
        const dur = track ? getComputedStyle(track).transitionDuration : '0s';
        const resting = dur === '0s' || dur === '0ms';
        const sel = document.querySelector('.rules-shell .tabs button.sel');
        const doc = document.scrollingElement.scrollTop;
        const aligned = !!(resting && hit && Math.abs(hit.top) <= 1 && vis && hit.tab === vis.dataset.tab && (!want || hit.tab === want) && sel && sel.dataset.v === hit.tab && doc === 0);
        if (aligned) return r({ ok: true, tab: hit.tab, top: hit.top, doc, sel: sel.dataset.v });
        if (Date.now() - t0 > ${ms}) return r({ ok: false, tab: hit ? hit.tab : '', vis: vis ? vis.dataset.tab : '', sel: sel ? sel.dataset.v : '', top: hit ? hit.top : null, rows: rows.map(p => p.tab + ':' + p.top).join(' '), doc });
        requestAnimationFrame(tick);
      };
      tick();
    })`);
    const expectPage = async (tab, msg) => {
      const s = await settled(tab);
      assert(s.ok, msg + ' ' + JSON.stringify(s));
      return s;
    };
    const atEdge = (tab, edge) => cdp.eval(`(() => { const p = document.querySelector(${JSON.stringify('.rules-page[data-tab="' + tab + '"]')}); if (!p) return 0; p.scrollTop = ${edge === 'end' ? 'p.scrollHeight' : '0'}; return Math.round(p.scrollTop); })()`);
    const shiftOf = (tab) => cdp.eval(`(() => { const pager = document.querySelector('.rules-pager'); const p = document.querySelector(${JSON.stringify('.rules-page[data-tab="' + tab + '"]')}); const pr = pager.getBoundingClientRect(); return Math.round(p.getBoundingClientRect().top - pr.top); })()`);
    async function swipe(y0, y1, steps, pause) {
      const p = await pointer();
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: y0 }] });
      for (let i = 1; i <= steps; i++) {
        const y = Math.round(y0 + (y1 - y0) * (i / steps));
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x, y }] });
        if (pause) await sleep(pause);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: p.x, y: Math.round(y1) }] });
      return p;
    }
    async function holdSwipe(dir, fraction) {
      const p = await pointer();
      const dist = Math.round(p.h * fraction);
      const y1 = p.y + (dir > 0 ? -dist : dist);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] });
      for (let i = 1; i <= 4; i++) {
        const y = Math.round(p.y + (y1 - p.y) * (i / 4));
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: p.x, y }] });
      }
      return { p, y1 };
    }
    async function release(p, y) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: p.x, y: Math.round(y) }] });
    }
    async function openTab(tab) {
      await cdp.eval(`document.querySelector('.rules-shell .tabs button[data-v=${JSON.stringify(tab)}]').click()`);
      await expectPage(tab, 'tab opens ' + tab);
    }

    await setSize(375, 812);
    await openRules();
    let info = await table();
    assert(info.rows[0].join(',') === '人數,5,6,7,8,9,10,11,12', '375 headers ' + info.rows[0].join(','));
    assert(info.rows[1].join(',') === '好人,3,4,4,5,6,6,7,7', '375 good row is 7 at 12 players');
    assert(info.rows[2].join(',') === '壞人,2,2,3,3,3,4,4,5', '375 evil row unchanged');
    for (let i = 1; i < info.rows[0].length; i++) {
      const sum = Number(info.rows[1][i]) + Number(info.rows[2][i]);
      assert(sum === Number(info.rows[0][i]), '375 ' + info.rows[0][i] + ' players add up (' + sum + ')');
    }
    assert(info.pages === 11, 'eleven rule pages, including 術士, 不忠僕從 and 牧師 (' + info.pages + ')');
    const ruleTabs = await cdp.eval(`[...document.querySelectorAll('.rules-shell .tabs button')].map(b => b.dataset.v).join(',')`);
    assert(ruleTabs.includes('sorcerer') && ruleTabs.includes('unfaithful') && ruleTabs.includes('pastor') && ruleTabs.includes('overview'), 'rules tabs keep the boards ' + ruleTabs);
    assert(info.pageH.every(h => Math.abs(h - info.ph) <= 2), 'each page is one pager viewport ' + info.pageH.join(',') + ' vs ' + info.ph);
    assert(info.table.l >= info.shell.l - 1 && info.table.r <= info.shell.r + 1, '375 table stays inside the rules shell');
    assert(info.table.r - info.table.l > 200 && info.rows[0].includes('12'), '375 table shows the 12 column');
    assert(info.sw <= info.cw + 1, '375 rules do not overflow horizontally');
    assert(info.shell.t + 0.5 >= info.bar.b - 1, '375 rules start below the top bar (' + info.shell.t + ' / ' + info.bar.b + ')');
    assert(info.shell.b <= info.ih + 1, '375 rules stay inside the viewport');
    assert(info.bodyOverflow === 'hidden', '375 rules lock document scroll');
    assert(info.tab === '概覽', 'opens on 概覽');
    const roomList = await rooms();
    console.log('375 page rooms ' + roomList.map(r => r.tab + ':' + r.max).join(' '));
    await expectPage('overview', '375 opens settled on 概覽');
    await cdp.shot('rules-375-overview');
    await cdp.shot('rules-table-375');

    const overviewRoom = roomList.find(r => r.tab === 'overview').max;
    assert(overviewRoom <= 18, '375 overview is one screen so a scroll turns the page (' + overviewRoom + ')');

    const p375 = await pointer();
    await swipe(p375.y, p375.y - 16, 4, 45);
    await expectPage('overview', '375 short drag snaps back instead of sticking between pages');
    const held = await holdSwipe(1, 0.55);
    const midShift = await shiftOf('overview');
    assert(midShift < -40, '375 finger-up drag follows toward the next page (' + midShift + ')');
    await cdp.shot('rules-375-drag-down-next');
    await release(held.p, held.y1);
    await expectPage('sides', '375 release after a downward drag lands on the next page');
    await sleep(60);
    await cdp.shot('rules-375-sides');
    await cdp.shot('rules-next-375');
    const back = await holdSwipe(-1, 0.55);
    const backShift = await shiftOf('sides');
    assert(backShift > 40, '375 finger-down drag follows toward the previous page (' + backShift + ')');
    await cdp.shot('rules-375-drag-up-prev');
    await release(back.p, back.y1);
    await expectPage('overview', '375 upward drag returns to 概覽');

    const burst = await cdp.eval(`(() => {
      const page = document.querySelector('.rules-page[data-tab="overview"]');
      const r = page.getBoundingClientRect();
      let n = 0;
      for (let i = 0; i < 10; i++) {
        const ev = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 24, clientX: r.left + 30, clientY: r.top + 80 });
        page.dispatchEvent(ev);
        n++;
      }
      return n;
    })()`);
    assert(burst === 10, 'trackpad burst dispatched');
    await expectPage('sides', '375 trackpad burst moves one page and does not skip or stick');
    await wheel(-140);
    await expectPage('overview', '375 wheel up returns to 概覽');
    const rev = await cdp.eval(`(() => {
      const page = document.querySelector('.rules-page[data-tab="overview"]');
      const r = page.getBoundingClientRect();
      const fire = (dy) => page.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: dy, clientX: r.left + 30, clientY: r.top + 80 }));
      fire(140);
      fire(-140);
      return document.querySelector('.rules-shell .tabs button.sel').dataset.v;
    })()`);
    await expectPage('overview', '375 reversing mid-turn does not stick, got ' + rev);
    await wheel(140);
    await expectPage('sides', '375 wheel down still advances after a reverse');

    await openTab('overview');
    const pull = await holdSwipe(-1, 0.28);
    const pullShift = await shiftOf('overview');
    assert(pullShift > 12, '375 first page pulls down instead of locking (' + pullShift + ')');
    await cdp.shot('rules-375-first-overscroll');
    await release(pull.p, pull.y1);
    await expectPage('overview', '375 first page settles back and is not stuck');
    await sleep(40);
    await cdp.shot('rules-375-first-settled');
    await wheel(-160);
    await sleep(420);
    await expectPage('overview', '375 wheel up on the first page stays put');
    await wheel(140);
    await expectPage('sides', '375 wheel down still leaves the first page');

    await openTab('win');
    await expectPage('win', '375 middle page 勝負');
    await sleep(40);
    await cdp.shot('rules-375-middle');
    const winRoom = (await rooms()).find(r => r.tab === 'win').max;
    if (winRoom > 18) await atEdge('win', 'end');
    await wheel(160);
    await expectPage('tips', '375 middle page wheel down goes to 思路');
    await sleep(40);
    await cdp.shot('rules-375-middle-next');
    await atEdge('tips', 'start');
    await wheel(-160);
    await expectPage('win', '375 middle page wheel up returns to 勝負');
    const pMid = await pointer();
    if (winRoom > 18) await atEdge('win', 'end');
    await swipe(pMid.y, pMid.y - Math.min(150, pMid.h * 0.28), 8, 0);
    await expectPage('tips', '375 middle swipe down goes next');
    await atEdge('tips', 'start');
    const pBack = await pointer();
    await swipe(pBack.y, pBack.y + Math.min(150, pBack.h * 0.28), 8, 0);
    await expectPage('win', '375 middle swipe up goes previous');

    await openTab('pastor');
    if ((await rooms()).find(r => r.tab === 'pastor').max > 18) await atEdge('pastor', 'end');
    await expectPage('pastor', '375 last page');
    await sleep(40);
    await cdp.shot('rules-375-last');
    await wheel(180);
    await sleep(420);
    await expectPage('pastor', '375 last page wheel down does not stick or trap');
    const endPull = await holdSwipe(1, 0.34);
    const endShift = await shiftOf('pastor');
    assert(endShift < -8, '375 last page pulls up instead of locking (' + endShift + ')');
    await cdp.shot('rules-375-last-overscroll');
    await release(endPull.p, endPull.y1);
    await expectPage('pastor', '375 last page settles back on 牧師');
    await sleep(40);
    await cdp.shot('rules-375-last-settled');
    await atEdge('pastor', 'start');
    await wheel(-160);
    await expectPage('unfaithful', '375 last page wheel up still goes to the previous page');

    await cdp.eval(`document.querySelector('.rules-shell .tabs button[data-v="quest"]').click()`);
    await expectPage('quest', '375 tab still jumps to 任務');
    await cdp.eval(`document.querySelector('.rules-page[data-tab="sides"] .rolecell').click()`);
    const peeked = await cdp.eval(`!document.getElementById('modal').classList.contains('hidden')`);
    assert(peeked, '375 role card still opens from 陣營');
    await cdp.eval(`document.getElementById('ok').click()`);
    await cdp.eval(`document.querySelector('#backBtn').click()`);
    const home = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (!document.querySelector('.rules-shell') && document.querySelector('[data-a="go"][data-v="rules"]')) { clearInterval(t); r(getComputedStyle(document.body).overflowY); } }, 40); setTimeout(() => r('timeout'), 4000); })`);
    assert(home !== 'hidden' && home !== 'timeout', 'leaving rules restores document scroll (' + home + ')');
    const scrolled = await cdp.eval(`(() => { const before = document.scrollingElement.scrollTop; window.scrollTo(0, 240); const after = document.scrollingElement.scrollTop; window.scrollTo(0, 0); return { before, after, h: document.scrollingElement.scrollHeight, ih: innerHeight }; })()`);
    assert(scrolled.after > scrolled.before, 'home still scrolls (' + scrolled.before + ' → ' + scrolled.after + ')');

    await setSize(390, 844);
    await openRules();
    info = await table();
    assert(info.rows[1].join(',') === '好人,3,4,4,5,6,6,7,7', '390 good row is 7 at 12 players');
    assert(info.rows[2][8] === '5' && Number(info.rows[1][8]) + Number(info.rows[2][8]) === 12, '390 twelve players are 7 + 5');
    assert(info.sw <= info.cw + 1, '390 rules do not overflow horizontally');
    assert(info.shell.t + 0.5 >= info.bar.b - 1, '390 rules start below the top bar');
    assert(info.shell.b <= info.ih + 1, '390 rules respect the bottom edge');
    assert(info.pageH.every(h => Math.abs(h - info.ph) <= 2), '390 each page fills the pager');
    console.log('390 page rooms ' + (await rooms()).map(r => r.tab + ':' + r.max).join(' '));
    await expectPage('overview', '390 opens settled');
    await cdp.shot('rules-390-overview');
    await cdp.shot('rules-table-390');
    const p390 = await pointer();
    await swipe(p390.y, p390.y - Math.min(160, p390.h * 0.3), 8, 0);
    await expectPage('sides', '390 swipe down advances to 陣營');
    await sleep(80);
    await cdp.shot('rules-390-sides');
    await cdp.shot('rules-next-390');
    const sidesRoom = (await rooms()).find(r => r.tab === 'sides').max;
    assert(sidesRoom > 40, '390 陣營 still scrolls inside the page (' + sidesRoom + ')');
    const beforeScroll = (await rooms()).find(r => r.tab === 'sides').top;
    const pRead = await pointer();
    await swipe(pRead.y, pRead.y - 70, 6, 16);
    const afterScroll = (await rooms()).find(r => r.tab === 'sides').top;
    await expectPage('sides', '390 reading swipe stays on 陣營');
    assert(afterScroll > beforeScroll + 20, '390 inner scroll moves on a tall page (' + beforeScroll + ' → ' + afterScroll + ')');
    await atEdge('sides', 'end');
    const pNext = await pointer();
    await swipe(pNext.y, pNext.y - Math.min(150, pNext.h * 0.28), 8, 0);
    await expectPage('knows', '390 swipe at the bottom of 陣營 advances and does not stick');
    await atEdge('knows', 'start');
    const pPrev = await pointer();
    await swipe(pPrev.y, pPrev.y + Math.min(150, pPrev.h * 0.28), 8, 0);
    await expectPage('sides', '390 swipe up from the next page returns to 陣營');

    await openTab('win');
    await cdp.shot('rules-390-middle');
    if ((await rooms()).find(r => r.tab === 'win').max > 18) await atEdge('win', 'end');
    await wheel(160);
    await expectPage('tips', '390 middle wheel down goes next');
    await sleep(40);
    await cdp.shot('rules-390-middle-next');
    await atEdge('tips', 'start');
    await wheel(-160);
    await expectPage('win', '390 middle wheel up goes previous');

    await openTab('overview');
    await wheel(-160);
    await sleep(420);
    await expectPage('overview', '390 first page wheel up does not trap');
    const pFirst = await pointer();
    await swipe(pFirst.y, pFirst.y + 110, 6, 0);
    await expectPage('overview', '390 first page swipe up settles back');
    await swipe(pFirst.y, pFirst.y - Math.min(150, pFirst.h * 0.28), 8, 0);
    await expectPage('sides', '390 first page can still advance');

    await openTab('pastor');
    if ((await rooms()).find(r => r.tab === 'pastor').max > 18) await atEdge('pastor', 'end');
    await wheel(180);
    await sleep(420);
    await expectPage('pastor', '390 last page wheel down does not trap');
    const pLast = await pointer();
    await swipe(pLast.y, pLast.y - 120, 6, 0);
    await expectPage('pastor', '390 last page swipe down settles back');
    await atEdge('pastor', 'start');
    await swipe(pLast.y, pLast.y + Math.min(150, pLast.h * 0.28), 8, 0);
    await expectPage('unfaithful', '390 last page swipe up goes previous');

    const note = [
      '規則介紹 paging: finger/wheel down moves to the next section, up moves to the previous section.',
      'A gesture always finishes on a whole page. It does not rest between pages.',
      'Tall sections (陣營 and others) scroll inside the page first. At the edge, the next swipe turns the page.',
      'The first page rubber-bands when you scroll up and then settles back, so the gesture is not locked.',
      'The last page rubber-bands when you scroll down and then settles back. Scrolling up still returns to the previous page.',
      'Tabs along the top still jump to a section.',
      'Stills: rules-375-overview / rules-375-sides, rules-390-overview / rules-390-sides.',
      'Down: rules-375-drag-down-next then rules-375-sides. Up: rules-375-drag-up-prev then back to 概覽.',
      'Ends: rules-375-first-overscroll, rules-375-first-settled, rules-375-last-overscroll, rules-375-last-settled.',
      'Middle: rules-375-middle (勝負) and rules-375-middle-next (思路); same pair at 390.',
    ].join('\\n');
    fs.writeFileSync(path.join(ART, 'rules-paging-note.txt'), note.replace(/\\n/g, '\n'));
    console.log('safe-area override ' + (safeArea ? 'applied' : 'not available'));
    console.log('RULES PAGER TESTS PASSED');
    process.exit(0);
  } finally {
    stop();
  }
})().catch(e => { console.error('FAILED', e); process.exit(1); });
