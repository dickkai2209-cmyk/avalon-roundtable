// An uploaded photo stays a selectable avatar after the player taps another face.
// Saving that choice restores avatar "photo" without sending the file again.
// Saving an animal leaves the stored photo bytes in place.
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const path = require('path');
const zlib = require('zlib');

const PORT = 36110 + (process.pid % 400);
const CDP_PORT = 46110 + (process.pid % 400);
const APP = 'http://127.0.0.1:' + PORT + '/';
const DATA = '/tmp/av-photo-keep-' + process.pid;
const ART = (process.env.OUT || '/workspace/avalon-artifacts');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(ART, { recursive: true });
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const HIDDEN = ['unfaithful', 'lancelot_good', 'lancelot_evil', 'sorcerer_good', 'sorcerer_evil', 'minion'];
const PUBLIC_ROLES = ['merlin', 'percival', 'servant', 'assassin', 'mordred', 'oberon', 'morgana'];

function png(w, h, rgbaAt) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 4 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = rgbaAt(x, y);
      const i = row + 1 + x * 4;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b; raw[i + 3] = a;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const SPLIT = png(128, 128, (x) => (x < 64 ? [255, 20, 147, 255] : [0, 128, 128, 255]));
const YELLOW = png(96, 96, () => [255, 210, 0, 255]);

function get(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); });
    req.on('error', reject);
    req.setTimeout(2500, () => { req.destroy(); reject(new Error('timeout')); });
  });
}
async function put(token, body) {
  const r = await fetch(APP + 'api/me', {
    method: 'PUT',
    headers: { Authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!r.ok) throw new Error(JSON.stringify(j));
  return j.user;
}
async function photoInfo(id) {
  const r = await fetch(APP + 'api/avatar/' + id);
  if (r.status === 404) return null;
  const buf = Buffer.from(await r.arrayBuffer());
  return { status: r.status, type: r.headers.get('content-type'), len: buf.length, hash: crypto.createHash('sha256').update(buf).digest('hex') };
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
  async shot(name) {
    await this.eval(`(() => { const t = document.querySelector('#toast'); if (t) t.classList.add('hidden'); const body = document.querySelector('.pe-body'); if (body) body.scrollTop = 0; })()`);
    await this.eval(`Promise.all([...document.querySelectorAll('.pe-av img, [data-prevphoto] img')].map(i => i.decode().catch(() => 0)))`);
    await sleep(60);
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    const buf = Buffer.from(data, 'base64');
    const file = path.join(ART, name + '.png');
    fs.writeFileSync(file, buf);
    const w = buf.readUInt32BE(16);
    assert(w === 375, name + ' still is 375 CSS px wide (' + w + ')');
    return file;
  }
}

const GRID = `(() => {
  const tile = document.querySelector('[data-prevphoto]');
  const cam = document.querySelector('[data-upload]');
  const prev = document.querySelector('.pe-av .av img');
  const img = tile && tile.querySelector('img');
  const lb = tile && tile.querySelector('.lb');
  const animal = [...document.querySelectorAll('.pe-grid')].find(g => !g.classList.contains('pe-roles'));
  const roles = [...document.querySelectorAll('.pe-roles [data-e]')].map(b => b.dataset.e);
  const beasts = animal ? [...animal.querySelectorAll('[data-e]')].map(b => b.dataset.e) : [];
  const order = animal ? [...animal.querySelectorAll('button')].slice(0, 3).map(b => b.getAttribute('data-upload') ? 'upload' : b.getAttribute('data-prevphoto') ? 'prev' : b.dataset.e) : [];
  const doc = document.documentElement;
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; };
  return {
    tiles: document.querySelectorAll('[data-prevphoto]').length,
    label: lb ? lb.textContent : '',
    sel: !!(tile && tile.classList.contains('sel')),
    ck: !!(tile && tile.querySelector('.ck')),
    cam: !!(cam && cam.querySelector('.lb') && cam.querySelector('.lb').textContent === '上載相片'),
    camSel: !!(cam && cam.classList.contains('sel')),
    tileSrc: img ? img.getAttribute('src') : '',
    prevSrc: prev ? prev.getAttribute('src') : '',
    tileW: img ? img.naturalWidth : 0,
    prevW: prev ? prev.naturalWidth : 0,
    roles, beasts, order,
    sw: doc.scrollWidth, cw: doc.clientWidth,
    tileBox: box(tile), labelBox: box(lb), prevBox: box(prev), camBox: box(cam),
    text: document.querySelector('.pe') ? document.querySelector('.pe').innerText : '',
  };
})()`;

function fits(state, tag) {
  assert(state.sw <= state.cw + 1, tag + ' editor has no horizontal overflow (' + state.sw + '/' + state.cw + ')');
  assert(state.cam && state.camBox && state.camBox.w > 20, tag + ' camera upload tile stays');
  if (!state.tiles) return;
  assert(state.label === '已上載相片', tag + ' previous photo is labelled 已上載相片');
  assert(state.tileBox.t >= 0 && state.tileBox.b <= 820 && state.tileBox.w > 40, tag + ' previous-photo tile is on screen ' + JSON.stringify(state.tileBox));
  assert(state.labelBox.l >= state.tileBox.l - 1 && state.labelBox.r <= state.tileBox.r + 1, tag + ' label stays inside the tile');
  assert(state.prevBox && state.prevBox.w >= 60 && state.prevBox.h >= 60, tag + ' top preview is visible');
}

(async () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
  const appSrc = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  assert(html.includes('app.js?v=124') && html.includes('style.css?v=115'), 'app cache is 116 and style cache is 109');
  for (const v of [95, 96, 97, 98, 103, 104, 105, 106, 107, 108]) assert(!html.includes('app.js?v=' + v), 'app cache ' + v + ' is not reused');
  for (const v of [98, 99, 102, 103, 104, 105, 106]) assert(!html.includes('style.css?v=' + v), 'style cache ' + v + ' is not reused');
  assert(appSrc.includes('data-prevphoto') && appSrc.includes('已上載相片') && appSrc.includes('上載相片'), 'picker keeps both the stored photo and the camera tile');
  assert(appSrc.includes('d._photoFresh') && appSrc.includes("else if (d.hasPhoto) body.avatar = 'photo'"), 'a stored photo can be selected again without a new file');
  assert(serverSrc.includes("req.body.avatar === 'photo'") && serverSrc.includes('existing.length'), 'server restores avatar photo only when bytes are already stored');
  const roleAv = appSrc.slice(appSrc.indexOf('const ROLE_AV'), appSrc.indexOf('const ANIMALS'));
  assert(roleAv.includes("['merlin','梅林']") && !/unfaithful|lancelot|sorcerer|minion/.test(roleAv), 'avatar role list stays the public faces');

  const srv = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let chrome;
  const stop = () => { if (chrome) { try { chrome.kill('SIGKILL'); } catch (e) {} } try { srv.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', stop);
  try {
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('server')), 8000);
      srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
    });

    const bareKey = 'nophoto' + crypto.randomBytes(4).toString('hex');
    const bare = await fetch(APP + 'api/auth/guest', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ guestKey: bareKey, profile: { name: '無相', avatar: 'fox', bg: '#ffffff', fx: 'spot', pendant: 'none' } }),
    }).then(r => r.json());
    const denied = await put(bare.token, { avatar: 'photo', name: '無相' });
    assert(denied.avatar === 'fox' && denied.hasPhoto === false && !denied.photoUrl, 'avatar photo is not set when nothing is stored ' + JSON.stringify({ avatar: denied.avatar, hasPhoto: denied.hasPhoto }));
    assert(await photoInfo(bare.user.id) === null, 'a refused photo avatar stores no bytes');

    const guestKey = 'keepphoto' + crypto.randomBytes(4).toString('hex');
    const made = await fetch(APP + 'api/auth/guest', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ guestKey, profile: { name: '測相', avatar: 'fox', bg: '#ffffff', fx: 'spot', pendant: 'none' } }),
    }).then(r => r.json());
    const token = made.token;
    const userId = made.user.id;
    assert(made.user.avatar === 'fox' && made.user.hasPhoto === false, 'new player has no stored photo');

    chrome = spawn('google-chrome', [
      '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
      '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/chrome-photo-keep-' + process.pid, 'about:blank',
    ], { stdio: 'ignore' });
    let page;
    for (let i = 0; i < 40 && !page; i++) {
      try {
        const list = JSON.parse(await get('http://127.0.0.1:' + CDP_PORT + '/json/list'));
        page = list.find(t => t.type === 'page');
      } catch { await sleep(150); }
    }
    if (!page) throw new Error('no chrome page');
    const cdp = new CDP(page.webSocketDebuggerUrl);
    await cdp.ready();
    await cdp.send('Runtime.enable');
    const setSize = (w, h) => cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: true });
    await setSize(375, 812);
    await cdp.send('Page.navigate', { url: APP });
    await cdp.eval(`localStorage.setItem('cc.token', ${JSON.stringify(token)}); localStorage.setItem('cc.guest', ${JSON.stringify(guestKey)}); localStorage.setItem('cc.pid', ${JSON.stringify(userId)}); localStorage.setItem('cc.profile', JSON.stringify({ name:'測相', avatar:'fox', bg:'#ffffff', fx:'spot', pendant:'none' }));`);
    await cdp.send('Page.navigate', { url: APP });
    const home = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-a="profile"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    assert(home, 'home loaded');

    const openEditor = async () => {
      await cdp.eval(`document.querySelector('[data-a="profile"]').click()`);
      const ok = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('.pe-grid [data-upload]')) { clearInterval(t); r(1); } }, 30); setTimeout(() => r(0), 8000); })`);
      assert(ok, 'editor opened');
      await cdp.eval(`document.querySelector('#toast') && document.querySelector('#toast').classList.add('hidden')`);
    };
    const upload = async (buf) => {
      const b64 = buf.toString('base64');
      await cdp.eval(`(() => {
        const bin = Uint8Array.from(atob(${JSON.stringify(b64)}), c => c.charCodeAt(0));
        const file = new File([bin], 'face.png', { type: 'image/png' });
        const input = document.querySelector('#file');
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      })()`);
      const crop = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('#cropok')) { clearInterval(t); r(1); } }, 30); setTimeout(() => r(0), 8000); })`);
      assert(crop, 'crop sheet opened');
      await sleep(180);
      await cdp.eval(`document.querySelector('#cropok').click()`);
      const ready = await cdp.eval(`new Promise(r => { const t = setInterval(() => { const img = document.querySelector('[data-prevphoto] img'); if (img && img.complete && img.naturalWidth > 0 && !document.querySelector('#cropok')) { clearInterval(t); r(1); } }, 30); setTimeout(() => r(0), 8000); })`);
      assert(ready, 'previous-photo tile shows the uploaded image');
    };
    const sample = (sel) => cdp.eval(`(() => {
      const img = document.querySelector(${JSON.stringify(sel)});
      if (!img || !img.naturalWidth) return null;
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const x = c.getContext('2d');
      x.drawImage(img, 0, 0);
      const px = (fx) => { const ox = Math.max(0, Math.min(c.width - 1, Math.floor(c.width * fx))); const oy = Math.floor(c.height / 2); return [...x.getImageData(ox, oy, 1, 1).data]; };
      return { w: c.width, h: c.height, left: px(0.2), right: px(0.8) };
    })()`);
    const magenta = (p) => p && p[0] > 180 && p[1] < 100 && p[2] > 70;
    const teal = (p) => p && p[0] < 90 && p[1] > 60 && p[2] > 60;

    await openEditor();
    let state = await cdp.eval(GRID);
    assert(state.tiles === 0 && state.cam && !state.camSel, 'a player with no photo sees only the camera tile');
    assert(state.roles.join() === PUBLIC_ROLES.join(), 'role grid stays the seven public faces');
    assert(HIDDEN.every(k => !state.roles.includes(k) && !state.beasts.includes(k)), 'hidden roles are not in the avatar grid');
    assert(!/不忠|蘭斯洛特|術士|爪牙/.test(state.text), 'editor copy does not name a hidden role');
    fits(state, '375 empty');

    await upload(SPLIT);
    state = await cdp.eval(GRID);
    assert(state.tiles === 1 && state.order[0] === 'upload' && state.order[1] === 'prev', 'uploaded photo is its own tile beside the camera');
    assert(state.sel && state.ck && !state.camSel, 'the uploaded photo is the selected choice, not the camera tile');
    assert(state.tileSrc.startsWith('data:image/') && state.prevSrc === state.tileSrc, 'top preview shows the uploaded photo');
    assert(state.tileW >= 64, 'uploaded tile image loaded');
    let colors = await sample('[data-prevphoto] img');
    assert(magenta(colors.left) && teal(colors.right), 'tile shows the uploaded picture ' + JSON.stringify(colors));
    const previewColors = await sample('.pe-av .av img');
    assert(magenta(previewColors.left) && teal(previewColors.right), 'preview shows the uploaded picture ' + JSON.stringify(previewColors));
    fits(state, '375 selected');
    const shotSelected = await cdp.shot('photo-selected-375');

    const picked = await cdp.eval(`(() => {
      const f = document.querySelector('#file');
      let n = 0;
      f.click = () => { n++; };
      document.querySelector('[data-upload]').click();
      const tile = document.querySelector('[data-prevphoto]');
      return { n, sel: tile.classList.contains('sel'), src: tile.querySelector('img').getAttribute('src'), camSel: document.querySelector('[data-upload]').classList.contains('sel') };
    })()`);
    assert(picked.n === 1 && picked.sel && !picked.camSel && picked.src === state.tileSrc, 'camera tile still opens the file picker and does not cancel the photo');

    await cdp.eval(`document.querySelector('[data-e="panda"]').click()`);
    await sleep(40);
    state = await cdp.eval(GRID);
    assert(state.tiles === 1 && state.tileSrc.startsWith('data:image/') && !state.sel, 'tapping a panda leaves the uploaded photo as a choice');
    assert(state.prevSrc.includes('/img/av/panda.webp'), 'preview follows the panda');
    assert(state.tileW >= 64, 'panda selection does not drop the photo image');
    const kept = await sample('[data-prevphoto] img');
    assert(magenta(kept.left) && teal(kept.right), 'the tile still shows the uploaded picture after another avatar');
    fits(state, '375 panda');
    const shotKept = await cdp.shot('photo-kept-after-other-avatar-375');

    await setSize(390, 844);
    await sleep(80);
    const wide = await cdp.eval(GRID);
    fits(wide, '390 panda');
    assert(wide.tiles === 1 && wide.prevSrc.includes('/img/av/panda.webp') && !wide.sel, '390 keeps the uploaded photo beside the panda choice');
    assert(HIDDEN.every(k => !wide.roles.includes(k)), '390 does not leak hidden roles');

    await setSize(375, 812);
    await sleep(60);
    await cdp.eval(`document.querySelector('[data-prevphoto]').click()`);
    await sleep(40);
    state = await cdp.eval(GRID);
    assert(state.sel && state.ck && state.prevSrc === state.tileSrc && state.tileSrc.startsWith('data:image/'), 'tapping the previous photo selects it again');
    const back = await sample('.pe-av .av img');
    assert(magenta(back.left) && teal(back.right), 'top preview shows the uploaded photo again ' + JSON.stringify(back));
    fits(state, '375 reselected');
    const shotBack = await cdp.shot('photo-reselected-preview-375');

    await cdp.eval(`document.querySelector('[data-e="merlin"]').click()`);
    await sleep(30);
    const rolePick = await cdp.eval(GRID);
    assert(rolePick.tiles === 1 && rolePick.tileSrc === state.tileSrc && rolePick.prevSrc.includes('/img/av/merlin.webp') && !rolePick.sel, 'tapping a role does not remove the uploaded photo');
    assert(rolePick.roles.join() === PUBLIC_ROLES.join(), 'role faces stay public after the photo tile is added');
    await cdp.eval(`document.querySelector('[data-prevphoto]').click()`);

    await cdp.eval(`(() => {
      window.__puts = [];
      const orig = window.fetch;
      window.fetch = function(url, opt) {
        try {
          if (opt && String(opt.method || '').toUpperCase() === 'PUT' && String(url).includes('/api/me')) window.__puts.push(JSON.parse(opt.body));
        } catch (e) {}
        return orig.apply(this, arguments);
      };
    })()`);
    const save = async () => {
      const before = await cdp.eval(`window.__puts.length`);
      await cdp.eval(`document.querySelector('#ok').click()`);
      const closed = await cdp.eval(`new Promise(r => { const t = setInterval(() => { const modal = document.querySelector('#modal'); if (modal && modal.classList.contains('hidden') && window.__puts.length > ${before}) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
      assert(closed, 'save closed the editor');
      return cdp.eval(`(() => { const b = window.__puts[window.__puts.length - 1]; return { avatar: b.avatar == null ? null : b.avatar, photo: Object.prototype.hasOwnProperty.call(b, 'photo') }; })()`);
    };

    const first = await save();
    assert(first.photo && first.avatar == null, 'the first save uploads the new photo bytes');
    let user = await fetch(APP + 'api/me', { headers: { Authorization: 'Bearer ' + token } }).then(r => r.json()).then(j => j.user);
    assert(user.avatar === 'photo' && user.hasPhoto === true && user.photoUrl && user.photoUrl.includes('/api/avatar/'), 'saved avatar is the photo');
    const stored = await photoInfo(userId);
    assert(stored && stored.status === 200 && stored.type.includes('jpeg') && stored.len > 100, 'photo bytes are stored');

    await openEditor();
    state = await cdp.eval(GRID);
    assert(state.tiles === 1 && state.sel && state.tileSrc.includes('/api/avatar/') && state.cam, 'reopening shows the stored photo as its own choice');
    await cdp.eval(`document.querySelector('[data-e="panda"]').click()`);
    const animalBody = await save();
    assert(animalBody.avatar === 'panda' && !animalBody.photo, 'saving a panda does not send the photo again');
    user = await fetch(APP + 'api/me', { headers: { Authorization: 'Bearer ' + token } }).then(r => r.json()).then(j => j.user);
    const afterAnimal = await photoInfo(userId);
    assert(user.avatar === 'panda' && user.hasPhoto === true && !user.photoUrl, 'panda is the avatar and the stored photo is still flagged');
    assert(afterAnimal && afterAnimal.hash === stored.hash && afterAnimal.len === stored.len, 'saving an animal does not delete the stored photo');

    await openEditor();
    state = await cdp.eval(GRID);
    assert(state.tiles === 1 && !state.sel && state.tileSrc.includes('/api/avatar/') && state.prevSrc.includes('/img/av/panda.webp'), 'after a panda save the previous photo is still a choice');
    await cdp.eval(`document.querySelector('[data-prevphoto]').click()`);
    await sleep(40);
    state = await cdp.eval(GRID);
    assert(state.sel && state.prevSrc.includes('/api/avatar/') && state.prevW > 0, 'choosing the stored photo puts it back on the preview');
    const restoredColors = await sample('.pe-av .av img');
    assert(magenta(restoredColors.left) && teal(restoredColors.right), 'preview is the stored upload, not a new file ' + JSON.stringify(restoredColors));
    const restore = await save();
    assert(restore.avatar === 'photo' && !restore.photo, 'selecting the stored photo restores avatar photo without re-uploading');
    user = await fetch(APP + 'api/me', { headers: { Authorization: 'Bearer ' + token } }).then(r => r.json()).then(j => j.user);
    const afterRestore = await photoInfo(userId);
    assert(user.avatar === 'photo' && user.hasPhoto === true && user.photoUrl, 'avatar is photo again');
    assert(afterRestore.hash === stored.hash && afterRestore.len === stored.len, 'restoring the photo does not rewrite the bytes');

    await openEditor();
    await upload(YELLOW);
    state = await cdp.eval(GRID);
    assert(state.tiles === 1 && state.sel && state.tileSrc.startsWith('data:image/'), 'a new upload replaces the tile image');
    const yellow = await sample('[data-prevphoto] img');
    assert(yellow.left[0] > 200 && yellow.left[1] > 150 && yellow.right[0] > 200, 'the tile shows the new photo ' + JSON.stringify(yellow));
    const replaced = await save();
    assert(replaced.photo, 'saving the new photo uploads the replacement');
    const afterReplace = await photoInfo(userId);
    user = await fetch(APP + 'api/me', { headers: { Authorization: 'Bearer ' + token } }).then(r => r.json()).then(j => j.user);
    assert(user.avatar === 'photo' && afterReplace.hash !== stored.hash, 'the new photo replaces the stored bytes');

    console.log('stills', shotSelected, shotKept, shotBack);
  } finally {
    stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
