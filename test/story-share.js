// Instagram Stories and Threads copy the picture, then open the app.
// 儲存圖片 still saves. 分享… stays the system share sheet.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 3219;
const APP = 'http://127.0.0.1:' + PORT + '/';
const CDP_PORT = 9341;
const OUT = process.env.OUT || '/tmp/av-story-share';
const DATA = '/tmp/av-story-share-' + Date.now();
fs.mkdirSync(OUT, { recursive: true });
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const root = path.join(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

assert(html.includes('style.css?v=107') && html.includes('app.js?v=110') && html.includes('review.js?v=4') && html.includes('voice.js?v=5'), 'style cache is 107, app is 110, review stays 4, voice stays 5');
assert(!html.includes('style.css?v=106') && !html.includes('style.css?v=105') && !html.includes('style.css?v=104') && !html.includes('style.css?v=103') && !html.includes('app.js?v=109') && !html.includes('app.js?v=108') && !html.includes('app.js?v=107'), 'previous caches are not reused');
assert(app.includes("case 'story': return storySheet(window.__lastRecord)"), 'post-game recap opens the story sheet');
assert(app.includes("case 'storystats': return storySheet(null)"), 'profile stats open the same story sheet');
assert(app.includes("case 'sharecard': return shareSheet(window.__lastRecord)"), 'end-summary share opens the result sheet');
assert(app.includes("$('#sh', el).onclick = () => shareSheet(r)"), 'poster share opens the result sheet');
assert(app.includes('data-a="story"') && app.includes('data-a="storystats"'), 'both story buttons remain');

const handoff = app.slice(app.indexOf('async function shareImageTo'), app.indexOf('function shareSheet'));
assert(!handoff.includes('.download') && !handoff.includes('createElement(\'a\')'), 'the app handoff does not download');
assert(!handoff.includes('sharePngFile') && !handoff.includes('navigator.share') && !handoff.includes('canShareFiles'), 'Instagram and Threads do not open the system share sheet');
const copyAt = handoff.indexOf('await copyPng');
const jumpAt = handoff.indexOf('await jumpToApp');
assert(copyAt >= 0 && jumpAt > copyAt, 'the phone handoff awaits the clipboard copy, then opens the app');
const miss = app.slice(app.indexOf('function shareMissText'), app.indexOf('function showShareMiss'));
assert(miss.includes('如果${place}未有呢張圖，請長按貼上') && miss.includes('再到 App 內挑選相片') && miss.includes('請確認已安裝'), 'miss text covers paste, save, and a missing app');
assert(!miss.includes('系統') && !miss.includes('清單') && !miss.includes('請揀'), 'miss text does not mention a system list');
const urlFn = app.slice(app.indexOf('function storyAppUrl'), app.indexOf('function jumpToApp'));
assert(urlFn.includes('instagram://story-camera') && urlFn.includes('package=com.instagram.android'), 'Instagram opens the story camera');
assert(urlFn.includes('barcelona://create') && urlFn.includes('package=com.instagram.barcelona') && urlFn.includes('https://www.threads.net/intent/post'), 'Threads opens a new post');
assert(!urlFn.includes('ADD_TO_STORY') && !urlFn.includes('source_application') && !urlFn.includes('instagram-stories://'), 'official Stories API is not called without an App ID');
const gap = app.slice(app.indexOf("Instagram's official Stories API"), app.indexOf('const IS_ANDROID'));
assert(gap.includes('Facebook App ID') && gap.includes('ADD_TO_STORY'), 'the missing Facebook App ID is documented');
const storyFn = app.slice(app.indexOf('async function storySheet'), app.indexOf('async function posterDialog'));
assert(storyFn.includes("$('#s_ig', el).onclick = () => shareImageTo('ig'"), 'Instagram 限時動態 uses the app handoff');
assert(storyFn.includes("$('#s_th', el).onclick = () => shareImageTo('threads'"), 'Threads uses the app handoff');
assert(storyFn.includes("$('#s_dl', el).onclick = save") && storyFn.includes('a.download = file.name'), '儲存圖片 still saves');
assert(storyFn.includes('分享…') && storyFn.includes('navigator.share'), '分享… stays a system share');
assert(storyFn.includes('會直接打開對應 App') && storyFn.includes('請長按貼上'), 'sheet explains the direct app handoff');
assert(!storyFn.includes('系統彈出') && !storyFn.includes('請揀該 App') && !storyFn.includes('系統清單'), 'sheet does not ask people to pick from a system list');
assert(storyFn.includes('Instagram 限時動態') && storyFn.includes('儲存圖片'), 'sheet labels stay');
const sheetFn = app.slice(app.indexOf('function shareSheet'), app.indexOf('async function makeStory'));
assert(sheetFn.includes("shareImageTo(target") && sheetFn.includes("handoff('ig')") && sheetFn.includes("handoff('threads')"), 'result-sheet Instagram and Threads use the same handoff');
assert(!sheetFn.includes('.download') && !sheetFn.includes('threads.net/intent/post'), 'result sheet no longer downloads or posts text-only Threads');
assert(!app.includes('instagram-stories://share'), 'the empty Stories scheme is not the path');

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }).on('error', reject);
  });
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

const REC = JSON.stringify({
  gid: 'g1story', winner: 'good', n: 5, room: 'AB12', myId: 'a', mvp: 'a',
  players: [
    { id: 'a', name: '甲', role: 'merlin', seat: 1, avatar: 'fox', bg: '#ffffff' },
    { id: 'b', name: '乙', role: 'assassin', seat: 2, avatar: 'wolf', bg: '#ffffff' },
    { id: 'c', name: '丙', role: 'servant', seat: 3, avatar: 'panda', bg: '#ffffff' },
    { id: 'd', name: '丁', role: 'percival', seat: 4, avatar: 'bunny', bg: '#ffffff' },
    { id: 'e', name: '戊', role: 'minion', seat: 5, avatar: 'cat', bg: '#ffffff' },
  ],
  quests: [{ success: true, fails: 0 }], rounds: [],
  scores: { a: { total: 10, rank: 1, items: [] } },
});

(async () => {
  const srv = spawn(process.execPath, ['server.js'], { cwd: root, env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('server')), 8000); srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } }); });
  const chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/chrome-story-share-' + Date.now(), 'about:blank'], { stdio: 'ignore' });
  const stop = () => { try { chrome.kill('SIGKILL'); } catch (e) {} try { srv.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', stop);
  let page;
  for (let i = 0; i < 40 && !page; i++) { try { const list = JSON.parse(await get('http://127.0.0.1:' + CDP_PORT + '/json/list')); page = list.find(t => t.type === 'page'); } catch { await sleep(150); } }
  if (!page) throw new Error('no chrome page');
  const cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.ready();
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  const setSize = (w, h) => cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
  const boot = async (ua, w, h) => {
    await cdp.send('Emulation.setUserAgentOverride', { userAgent: ua });
    await setSize(w, h);
    await cdp.send('Page.navigate', { url: APP });
    const ok = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (window.__av && window.__av.storySheet) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    assert(ok === 1, 'app booted');
  };
  const install = () => cdp.eval(`(() => {
    window.__shares = [];
    window.__jumps = [];
    window.__downloads = [];
    window.__opens = [];
    window.__copied = 0;
    window.__order = [];
    window.__shareMode = 'ok';
    window.__jumpOk = true;
    window.__copyFail = false;
    navigator.share = async (data) => {
      const mode = window.__shareMode || 'ok';
      if (mode === 'abort') { const e = new Error('abort'); e.name = 'AbortError'; throw e; }
      if (mode === 'block') { const e = new Error('no'); e.name = 'NotAllowedError'; throw e; }
      const files = data && data.files ? [...data.files] : [];
      window.__shares.push({ n: files.length, title: data.title, text: data.text, url: data.url, types: files.map(f => f.type), names: files.map(f => f.name), keys: Object.keys(data) });
    };
    navigator.canShare = (data) => { if (window.__shareMode === 'nofile') return false; return !!(data && data.files && data.files.length); };
    window.__avJump = (url) => { window.__order.push('jump'); window.__jumps.push(url); return window.__jumpOk !== false; };
    window.open = (url) => { window.__opens.push(String(url)); return { closed: false }; };
    if (!navigator.clipboard) navigator.clipboard = {};
    navigator.clipboard.write = async () => {
      window.__order.push('copy-start');
      await new Promise(r => setTimeout(r, 40));
      if (window.__copyFail) throw new Error('clipboard');
      window.__order.push('copy-end');
      window.__copied += 1;
    };
    if (!window.__clickPatched) {
      window.__clickPatched = true;
      const orig = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) { window.__downloads.push(this.download); return; }
        return orig.apply(this, arguments);
      };
    }
    return true;
  })()`);
  const openStory = async () => {
    const ok = await cdp.eval(`(async () => { await window.__av.storySheet(null); return !!document.querySelector('#s_ig'); })()`, 30000);
    assert(ok, 'story sheet opened');
  };
  const press = (sel) => cdp.eval(`(async () => {
    window.__shares = []; window.__jumps = []; window.__downloads = []; window.__opens = []; window.__copied = 0; window.__order = [];
    const el = document.querySelector(${JSON.stringify(sel)});
    const ret = await el.onclick();
    const note = document.querySelector('#sh-note');
    const toast = document.querySelector('#toast');
    return { ret, shares: window.__shares, jumps: window.__jumps, downloads: window.__downloads, opens: window.__opens, copied: window.__copied, order: window.__order, note: note ? note.textContent : '', toast: toast.textContent, hidden: toast.classList.contains('hidden') };
  })()`, 25000);

  try {
    await boot(IOS, 375, 812);
    await cdp.eval(`localStorage.setItem('cc.profile', JSON.stringify({ name:'Dickson', avatar:'fox', bg:'#ffffff', fx:'none', pendant:'none' }))`);
    await boot(IOS, 375, 812);
    const phone = await cdp.eval(`({ ios: /iP(hone|ad|od)/.test(navigator.userAgent), android: /Android/i.test(navigator.userAgent) })`);
    assert(phone.ios && !phone.android, 'iPhone user agent');
    await openStory();
    const labels = await cdp.eval(`(() => {
      const t = id => document.querySelector(id).textContent;
      const note = document.querySelector('#sh-note').textContent;
      const img = document.querySelector('#sheet img');
      return { ig: t('#s_ig'), th: t('#s_th'), sys: t('#s_sys'), dl: t('#s_dl'), note, w: img.naturalWidth, h: img.naturalHeight };
    })()`);
    assert(labels.ig.includes('Instagram 限時動態') && labels.th.includes('Threads') && labels.sys.includes('分享') && labels.dl.includes('儲存圖片'), 'sheet buttons are Instagram, Threads, share, and save');
    assert(labels.note.includes('直接打開對應 App') && labels.note.includes('長按貼上'), 'sheet explains the direct app handoff');
    assert(!labels.note.includes('系統') && !labels.note.includes('清單') && !labels.note.includes('請揀'), 'sheet does not ask people to pick from a system list');
    assert(labels.w === 1080 && labels.h === 1920, 'story image is a 9:16 picture');
    const shot375 = await cdp.shot('share-sheet-375');
    await setSize(390, 844);
    await sleep(150);
    const shot390 = await cdp.shot('share-sheet-390');
    const box = await cdp.eval(`(() => {
      const sheet = document.querySelector('#sheet');
      const ids = ['#s_ig', '#s_th', '#s_sys', '#s_dl', '#sh-note'];
      const r = sheet.getBoundingClientRect();
      const bits = ids.map(id => { const e = document.querySelector(id); const b = e.getBoundingClientRect(); return { id, t: Math.round(b.top), b: Math.round(b.bottom), l: Math.round(b.left), r: Math.round(b.right), w: Math.round(b.width) }; });
      return { sw: innerWidth, sh: innerHeight, sheet: { t: Math.round(r.top), b: Math.round(r.bottom), w: Math.round(r.width) }, bits };
    })()`);
    assert(box.sw === 390, '390 viewport');
    for (const bit of box.bits) assert(bit.l >= -1 && bit.r <= box.sw + 1 && bit.w > 8, bit.id + ' stays inside the 390 sheet');
    console.log('shots', shot375, shot390);

    await install();
    let row = await press('#s_ig');
    assert(row.ret === 'opened' && !row.shares.length && row.copied === 1 && row.order.join(',') === 'copy-start,copy-end,jump' && row.jumps.length === 1 && row.jumps[0] === 'instagram://story-camera' && !row.downloads.length && !row.opens.length, 'iOS Instagram copies the picture, then opens the story camera, and does not use the system share sheet');
    assert(row.note.includes('已打開 Instagram') && row.note.includes('限時動態') && row.note.includes('長按貼上') && !row.note.includes('系統') && !row.note.includes('清單'), 'a successful Instagram open tells people to long-press paste');
    row = await press('#s_th');
    assert(row.ret === 'opened' && !row.shares.length && row.copied === 1 && row.order.join(',') === 'copy-start,copy-end,jump' && row.jumps.length === 1 && row.jumps[0].startsWith('barcelona://create?text=') && !row.downloads.length && !row.opens.length, 'iOS Threads copies the picture, then opens a new post, and does not use the system share sheet');
    assert(row.note.includes('已打開 Threads') && row.note.includes('新串文') && row.note.includes('長按貼上'), 'a successful Threads open tells people to long-press paste');
    row = await press('#s_sys');
    assert(row.shares.length === 1 && row.shares[0].n === 1 && row.shares[0].types[0] === 'image/png' && row.shares[0].names[0] === 'hk-avalon-story.png' && row.shares[0].title === 'HK阿瓦隆' && !row.downloads.length && !row.jumps.length && !row.copied, '分享… stays a system share of the picture');
    row = await press('#s_dl');
    assert(row.shares.length === 1 && row.shares[0].n === 1 && row.shares[0].names[0] === 'hk-avalon-story.png' && !row.downloads.length && !row.jumps.length && row.shares[0].title == null, 'iOS 儲存圖片 still offers the picture to save');

    await cdp.eval(`window.__copyFail = true`);
    row = await press('#s_ig');
    assert(row.ret === 'opened' && !row.shares.length && row.copied === 0 && row.order.join(',') === 'copy-start,jump' && row.jumps[0] === 'instagram://story-camera' && row.note.includes('已打開 Instagram') && row.note.includes('儲存圖片') && row.note.includes('挑選相片') && !row.note.includes('長按貼上'), 'a failed copy still opens Instagram and points at 儲存圖片');
    await cdp.eval(`window.__copyFail = false; window.__jumpOk = false`);
    row = await press('#s_th');
    assert(row.ret === 'blocked' && !row.shares.length && row.copied === 1 && row.order[0] === 'copy-start' && row.order[row.order.length - 1] === 'jump' && row.jumps[0].startsWith('barcelona://create?text=') && row.note.includes('開唔到 Threads') && row.note.includes('請確認已安裝') && row.note.includes('分享…') && row.note.includes('儲存圖片') && !row.downloads.length, 'a Threads app that does not open asks to confirm it is installed');
    await cdp.eval(`window.__jumpOk = true`);

    const both = await cdp.eval(`(async () => {
      window.__jumpOk = true;
      window.__copyFail = false;
      window.__shares = []; window.__downloads = []; window.__jumps = []; window.__opens = []; window.__copied = 0; window.__order = [];
      window.__av.shareSheet(${REC});
      await new Promise(r => { const t = setInterval(() => { if (document.querySelector('#ig') && document.querySelector('#th')) { clearInterval(t); r(); } }, 40); });
      const igRet = await document.querySelector('#ig').onclick();
      const ig = { ret: igRet, shares: window.__shares.slice(), jumps: window.__jumps.slice(), downloads: window.__downloads.slice(), copied: window.__copied, order: window.__order.slice(), note: document.querySelector('#sh-note').textContent };
      window.__shares = []; window.__jumps = []; window.__downloads = []; window.__opens = []; window.__copied = 0; window.__order = [];
      const thRet = await document.querySelector('#th').onclick();
      const th = { ret: thRet, shares: window.__shares.slice(), jumps: window.__jumps.slice(), downloads: window.__downloads.slice(), copied: window.__copied, order: window.__order.slice(), note: document.querySelector('#sh-note').textContent };
      window.__copyFail = true;
      window.__shares = []; window.__jumps = []; window.__copied = 0; window.__order = [];
      const failRet = await document.querySelector('#ig').onclick();
      const fail = { ret: failRet, shares: window.__shares.slice(), jumps: window.__jumps.slice(), copied: window.__copied, note: document.querySelector('#sh-note').textContent };
      window.__copyFail = false;
      return { ig, th, fail, tag: document.querySelector('#th').tagName, link: !!document.querySelector('a[href*="threads.net"]') };
    })()`, 40000);
    assert(both.tag === 'BUTTON' && !both.link, 'result-sheet Threads is a button, not a text intent link');
    assert(both.ig.ret === 'opened' && !both.ig.shares.length && both.ig.copied === 1 && both.ig.order.join(',') === 'copy-start,copy-end,jump' && both.ig.jumps[0] === 'instagram://story-camera' && !both.ig.downloads.length && both.ig.note.includes('已打開 Instagram') && both.ig.note.includes('長按貼上'), 'result-sheet Instagram copies then opens the story camera');
    assert(both.th.ret === 'opened' && !both.th.shares.length && both.th.copied === 1 && both.th.order.join(',') === 'copy-start,copy-end,jump' && both.th.jumps[0].startsWith('barcelona://create?text=') && !both.th.downloads.length && both.th.note.includes('已打開 Threads'), 'result-sheet Threads copies then opens a new post');
    assert(both.fail.ret === 'opened' && !both.fail.shares.length && both.fail.copied === 0 && both.fail.jumps[0] === 'instagram://story-camera' && both.fail.note.includes('生成海報') && both.fail.note.includes('挑選相片'), 'result-sheet copy failure points at 生成海報');

    await boot(ANDROID, 390, 844);
    await install();
    await openStory();
    const android = await cdp.eval(`({ android: /Android/i.test(navigator.userAgent), ios: /iP(hone|ad|od)/.test(navigator.userAgent) })`);
    assert(android.android && !android.ios, 'Android user agent');
    row = await press('#s_ig');
    assert(row.ret === 'opened' && !row.shares.length && row.copied === 1 && row.order.join(',') === 'copy-start,copy-end,jump' && row.jumps[0] === 'intent://story-camera#Intent;scheme=instagram;package=com.instagram.android;end' && !row.downloads.length && row.note.includes('已打開 Instagram'), 'Android Instagram copies the picture and opens the story camera without the system share sheet');
    row = await press('#s_th');
    assert(row.ret === 'opened' && !row.shares.length && row.copied === 1 && row.jumps[0].startsWith('intent://create?text=') && row.jumps[0].includes('scheme=barcelona') && row.jumps[0].includes('package=com.instagram.barcelona') && !row.downloads.length && row.note.includes('已打開 Threads'), 'Android Threads opens the Threads composer');
    row = await press('#s_dl');
    assert(row.downloads.length === 1 && row.downloads[0] === 'hk-avalon-story.png' && !row.jumps.length && row.toast.includes('圖片已儲存'), 'Android 儲存圖片 still downloads');

    await boot(DESKTOP, 390, 844);
    await install();
    await openStory();
    row = await press('#s_ig');
    assert(row.ret === 'desktop' && !row.shares.length && !row.jumps.length && !row.downloads.length && row.note.includes('電腦版開唔到 Instagram'), 'desktop Instagram explains the fallback and does not download');
    row = await press('#s_th');
    assert(row.ret === 'desktop' && row.opens.length === 1 && row.opens[0].startsWith('https://www.threads.net/intent/post?text=') && !row.downloads.length && row.note.includes('電腦版未能把圖片附上 Threads'), 'desktop Threads opens the text composer and does not download');
    row = await press('#s_dl');
    assert(row.downloads.length === 1 && row.downloads[0] === 'hk-avalon-story.png', 'desktop 儲存圖片 still downloads');

    const art = (process.env.OUT || '/workspace/avalon-artifacts');
    fs.mkdirSync(art, { recursive: true });
    fs.copyFileSync(shot375, path.join(art, 'share-sheet-375.png'));
    fs.copyFileSync(shot375, path.join(art, 'ig-threads-sheet-375.png'));
    fs.copyFileSync(shot390, path.join(art, 'share-sheet-390.png'));
    console.log('STORY SHARE TESTS PASSED');
  } finally { stop(); }
})().catch((e) => { console.error(e); process.exit(1); });
