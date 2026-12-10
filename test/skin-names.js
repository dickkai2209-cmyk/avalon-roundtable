// Role-name contrast + single line (t131/t132) and large skin preview (t130).
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 3211;
const APP = 'http://127.0.0.1:' + PORT + '/';
const CDP = 9341;
const OUT = process.env.OUT || '/tmp/av-skins';
const DATA = '/tmp/av-skin-' + Date.now();
fs.mkdirSync(OUT, { recursive: true });
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const lum = (css) => {
  const m = String(css).match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return 0;
  const [r, g, b] = [1, 2, 3].map(i => Number(m[i]) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }).on('error', reject);
  });
}
class Page {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
    this.ws.addEventListener('message', ev => { const msg = JSON.parse(ev.data); if (msg.id && this.pending.has(msg.id)) { const p = this.pending.get(msg.id); this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); } }); }
  ready() { return new Promise(r => this.ws.addEventListener('open', r, { once: true })); }
  send(method, params = {}, timeout = 60000) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error('timeout ' + method)); }, timeout);
      this.pending.set(id, { resolve: v => { clearTimeout(t); resolve(v); }, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, timeout = 60000) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeout);
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails.exception || r.exceptionDetails).slice(0, 900));
    return r.result && r.result.value;
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(data, 'base64'));
  }
}

(async () => {
  const srv = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0' }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('server')), 8000); srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } }); });
  const chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=' + CDP, '--user-data-dir=/tmp/chrome-skin-names', 'about:blank'], { stdio: 'ignore' });
  let page;
  for (let i = 0; i < 40 && !page; i++) { try { page = JSON.parse(await get('http://127.0.0.1:' + CDP + '/json/list')).find(t => t.type === 'page'); } catch { await sleep(150); } }
  if (!page) throw new Error('no chrome');
  const cdp = new Page(page.webSocketDebuggerUrl);
  await cdp.ready();
  await cdp.send('Runtime.enable');
  const size = (w, h) => cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
  try {
    await size(375, 812);
    await cdp.send('Page.navigate', { url: APP });
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-v="skins"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    await cdp.eval(`document.querySelector('[data-v="skins"]').click()`);
    const ready = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelectorAll('.skin[data-a="skin"] .rn').length >= 8) { clearInterval(t); r(document.querySelectorAll('.skin[data-a="skin"]').length); } }, 40); setTimeout(() => r(0), 8000); })`);
    assert(ready >= 8, 'skin picker mounted (' + ready + ' tiles)');

    const namesExpr = `(() => {
      const tiles = [...document.querySelectorAll('.skin[data-a="skin"]')];
      return tiles.map(tile => {
        const rn = tile.querySelector('.rn');
        const cs = getComputedStyle(rn);
        const r = rn.getBoundingClientRect();
        const card = tile.querySelector('.rc').getBoundingClientRect();
        return {
          role: tile.dataset.r, skin: tile.dataset.s, text: rn.textContent,
          label: tile.childNodes[tile.childNodes.length - 1].textContent.trim(),
          art: getComputedStyle(tile.querySelector('.art')).backgroundImage,
          lock: tile.classList.contains('lock'),
          lines: rn.getClientRects().length, sw: rn.scrollWidth, cw: rn.clientWidth,
          color: cs.color, size: parseFloat(cs.fontSize), weight: cs.fontWeight,
          whiteSpace: cs.whiteSpace, l: r.left, right: r.right, cardL: card.left, cardR: card.right,
          sel: tile.classList.contains('sel')
        };
      });
    })()`;

    for (const [w, h, tag] of [[375, 812, '375'], [390, 844, '390']]) {
      await size(w, h);
      await sleep(80);
      const rows = await cdp.eval(namesExpr);
      assert(rows.length >= 40, tag + ' checks every role skin tile (' + rows.length + ')');
      const roles = new Set(rows.map(x => x.role));
      assert(roles.size === 16, tag + ' covers the roster, including 不忠僕從, both 蘭斯洛特, both 術士, and the pastor board (' + [...roles].join(',') + ')');
      assert(roles.has('unfaithful') && roles.has('lancelot_good') && roles.has('lancelot_evil') && roles.has('sorcerer_good') && roles.has('sorcerer_evil'), tag + ' keeps 不忠僕從 and lists 蘭斯洛特 plus the 術士 pair');
      assert(roles.has('pastor') && roles.has('troublemaker') && roles.has('liar'), tag + ' lists 牧師、搗蛋鬼、騙子');
      const idsOf = (role) => rows.filter(x => x.role === role).map(x => x.skin).join(',');
      assert(idsOf('sorcerer_good') === idsOf('unfaithful') && idsOf('sorcerer_evil') === idsOf('minion') && idsOf('lancelot_good') === idsOf('minion'), tag + ' 術士 and 蘭斯洛特 use the same skin slots as the other roles without a separate outfit');
      const c2 = rows.filter(x => x.skin === 'classic2');
      assert(c2.length === 13 && c2.every(x => x.label === '經典2' && !x.lock && x.art.includes('/img/' + x.role + '_classic2.webp?v=1') && !x.art.includes('_t.') && !x.art.includes('servant_male')), tag + ' roles with 經典2 art keep a free master');
      assert(idsOf('pastor') === 'classic,moon,gold,blood' && idsOf('troublemaker') === idsOf('pastor') && idsOf('liar') === idsOf('pastor'), tag + ' the pastor board keeps 經典 and the filter skins');
      const face = (role, skin) => rows.find(x => x.role === role && x.skin === skin);
      assert(face('pastor', 'classic').text === '牧師' && face('pastor', 'classic').art.includes('/img/pastor.webp') && !face('pastor', 'classic').art.includes('classic2') && face('pastor', 'moon').art.includes('/img/pastor.webp') && !face('pastor', 'moon').art.includes('classic2'), tag + ' 牧師 uses the original card, including 月影');
      assert(face('troublemaker', 'classic').text === '搗蛋鬼' && face('troublemaker', 'gold').art.includes('/img/troublemaker.webp?v=1') && !face('troublemaker', 'gold').art.includes('classic2'), tag + ' 搗蛋鬼 uses the original card');
      assert(face('liar', 'classic').text === '騙子' && face('liar', 'blood').art.includes('/img/liar.webp?v=1') && !face('liar', 'blood').art.includes('classic2'), tag + ' 騙子 uses the original card');
      assert(idsOf('merlin').startsWith('classic,classic2,') && idsOf('assassin').startsWith('classic,classic2,'), tag + ' 經典2 sits next to 經典');
      assert(idsOf('servant').startsWith('classic,classic_male,classic2,'), tag + ' 忠臣 keeps 經典 · 女 / 男, then 經典2');
      const servantClassic = rows.find(x => x.role === 'servant' && x.skin === 'classic');
      const servantMale = rows.find(x => x.role === 'servant' && x.skin === 'classic_male');
      assert(servantClassic && servantClassic.label.startsWith('經典 · 女') && servantMale && servantMale.label.startsWith('經典 · 男'), tag + ' servant classic labels stay 經典 · 女 / 男');
      assert(!idsOf('minion').includes('casual') && !idsOf('lancelot_evil').includes('festive') && idsOf('merlin').includes('casual') && idsOf('merlin').includes('festive'), tag + ' 日常便服 and 節日盛裝 stay on outfit roles');
      const good = rows.find(x => x.role === 'sorcerer_good');
      const evil = rows.find(x => x.role === 'sorcerer_evil');
      assert(good && good.text === '好人術士' && evil && evil.text === '壞人術士', tag + ' skin cards name the pair');
      for (const row of rows) {
        assert(row.lines === 1, tag + ' ' + row.role + '/' + row.skin + '「' + row.text + '」is one line (' + row.lines + ')');
        assert(row.whiteSpace === 'nowrap', tag + ' name does not wrap');
        assert(row.sw <= row.cw + 1, tag + ' ' + row.text + ' is not clipped (' + row.sw + '>' + row.cw + ')');
        assert(row.l >= row.cardL - 1 && row.right <= row.cardR + 1, tag + ' ' + row.text + ' stays inside its card');
        assert(lum(row.color) > 0.75, tag + ' ' + row.text + ' is high contrast (' + row.color + ')');
        assert(row.size >= 14, tag + ' ' + row.text + ' stays readable (' + row.size + 'px)');
      }
      const long = rows.filter(x => x.text === '莫德雷德的爪牙' || x.text === '亞瑟的忠臣' || x.text === '派西維爾');
      assert(long.length >= 3 && long.every(x => x.lines === 1 && x.sw <= x.cw + 1), tag + ' longest names stay one line');
      if (tag === '375') await cdp.shot('skin-names-375');
    }

    // Scroll a row, open a locked preview, close, scroll unchanged, no equip.
    await size(375, 812);
    await cdp.eval(`(() => { const row = document.querySelector('.skin[data-r="percival"]').closest('.skinrow'); row.scrollLeft = 120; window.scrollTo(0, 420); window.__mark = document.querySelector('#app'); })()`);
    const before = await cdp.eval(`(() => ({ y: window.scrollY, x: document.querySelector('.skin[data-r="percival"]').closest('.skinrow').scrollLeft, sel: document.querySelector('.skin[data-r="percival"][data-s="festive"]').classList.contains('sel'), href: location.href }))()`);
    await cdp.eval(`document.querySelector('.skin[data-r="percival"][data-s="festive"]').click()`);
    await sleep(200);
    const prev = await cdp.eval(`(() => {
      const ov = document.querySelector('.skinprev');
      const img = ov.querySelector('img');
      const rn = ov.querySelector('.rn');
      const en = ov.querySelector('.en');
      const btn = ov.querySelector('#sp-eq');
      const cs = getComputedStyle(img);
      const ncs = getComputedStyle(rn);
      const r = rn.getBoundingClientRect();
      const card = ov.querySelector('.sp-frame');
      const frame = card.getBoundingClientRect();
      const ir = img.getBoundingClientRect();
      return {
        open: !!ov, src: img.getAttribute('src'), fit: cs.objectFit, alt: img.alt,
        text: rn.textContent, en: en && en.textContent, lines: rn.getClientRects().length,
        color: ncs.color, size: parseFloat(ncs.fontSize),
        sw: rn.scrollWidth, cw: Math.ceil(frame.width),
        nw: img.naturalWidth, nh: img.naturalHeight, dw: img.clientWidth, dh: img.clientHeight,
        dpr: window.devicePixelRatio, vw: window.innerWidth, vh: window.innerHeight,
        subTop: ov.querySelector('.sp-sub').getBoundingClientRect().top,
        eqTop: btn.getBoundingClientRect().top,
        xBottom: ov.querySelector('#sp-x').getBoundingClientRect().bottom,
        btn: btn.textContent, dis: btn.disabled,
        side: card.classList.contains('evil') ? 'evil' : (card.classList.contains('good') ? 'good' : ''),
        pad: parseFloat(getComputedStyle(card).paddingTop),
        inset: parseFloat(getComputedStyle(ov.querySelector('.sp-inset')).borderTopWidth),
        corners: ov.querySelectorAll('.sp-c').length,
        crest: !!ov.querySelector('.sp-crest'),
        imgL: ir.left, imgT: ir.top, imgR: ir.right, imgB: ir.bottom,
        frameL: frame.left, frameT: frame.top, frameR: frame.right, frameB: frame.bottom,
        puts: 0, href: location.href, app: document.querySelector('#app') === window.__mark,
        docSW: document.documentElement.scrollWidth, docCW: document.documentElement.clientWidth,
        nameRight: r.right, frameRight: frame.right, nameLeft: r.left, frameLeft: frame.left
      };
    })()`);
    assert(prev.open && prev.href === before.href && prev.app, 'preview does not refresh or rebuild the picker');
    assert(prev.src.includes('/img/percival_festive.webp') && !prev.src.includes('_t.'), 'preview uses full festive art');
    assert(prev.nw === 480 && prev.nh === 640, 'preview bitmap is the full 480×640 file (' + prev.nw + '×' + prev.nh + ')');
    assert(prev.dw >= prev.vw * 0.8 && (prev.frameR - prev.frameL) >= prev.vw * 0.9, 'preview card fills most of the 375px width (art ' + Math.round(prev.dw) + ', frame ' + Math.round(prev.frameR - prev.frameL) + ', view ' + prev.vw + ')');
    assert(prev.frameT >= 0 && prev.subTop >= prev.frameB - 1 && prev.eqTop >= prev.subTop - 1 && prev.xBottom <= prev.vh + 1, 'caption, 換上, and 關閉 stay on screen below the card');
    assert(prev.fit === 'contain', 'preview art is contained, not cropped');
    assert(prev.nw > 0 && Math.abs(prev.dw / prev.dh - prev.nw / prev.nh) < 0.04, 'displayed art keeps its aspect ratio');
    assert(prev.side === 'good' && prev.pad >= 12 && prev.inset >= 1 && prev.corners === 4 && prev.crest, 'good preview sits in a rimmed card');
    assert(prev.imgL >= prev.frameL + 8 && prev.imgT >= prev.frameT + 8 && prev.imgR <= prev.frameR - 8 && prev.imgB <= prev.frameB - 8, 'art is inset inside the card frame');
    assert(prev.text === '派西維爾' && prev.lines === 1 && lum(prev.color) > 0.75 && prev.size >= 18, 'large preview Chinese name is one bright line');
    assert(prev.en === 'PERCIVAL', 'English stays a secondary label');
    assert(prev.nameLeft >= prev.frameLeft - 1 && prev.nameRight <= prev.frameRight + 1, 'preview name is not clipped');
    assert(prev.dis && /再玩 \d+ 場派西維爾即可解鎖/.test(prev.btn), 'locked preview disables equip with the real requirement (' + prev.btn + ')');
    assert(!before.sel, 'opening a locked skin does not equip it');
    assert(prev.docSW <= prev.docCW + 1, 'preview does not overflow the 375px page');
    await cdp.shot('skin-preview-percival-375');
    await cdp.eval(`document.querySelector('#sp-x').click()`);
    await sleep(50);
    const after = await cdp.eval(`(() => ({ y: window.scrollY, x: document.querySelector('.skin[data-r="percival"]').closest('.skinrow').scrollLeft, open: !!document.querySelector('.skinprev'), sel: document.querySelector('.skin[data-r="percival"][data-s="festive"]').classList.contains('sel') }))()`);
    assert(!after.open && !after.sel, 'close returns to the picker without equipping');
    assert(Math.abs(after.x - before.x) < 2 && Math.abs(after.y - before.y) < 2, 'close restores picker scroll (' + before.x + '/' + before.y + ' → ' + after.x + '/' + after.y + ')');

    // Unlocked casual is preview-only until 換上, then the existing success toast.
    await cdp.eval(`document.querySelector('.skin[data-r="merlin"][data-s="casual"]').click()`);
    await sleep(150);
    const casual = await cdp.eval(`(() => { const b = document.querySelector('#sp-eq'); return { text: b.textContent, dis: b.disabled, src: document.querySelector('.skinprev img').src, rn: document.querySelector('.skinprev .rn').textContent }; })()`);
    assert(casual.text === '換上' && !casual.dis && casual.rn === '梅林' && casual.src.includes('merlin_casual'), 'unlocked preview shows 換上 and does not equip yet');
    await cdp.shot('skin-preview-merlin-375');
    await size(390, 844);
    await sleep(40);
    const wide = await cdp.eval(`(() => { const img = document.querySelector('.skinprev img'); const rn = document.querySelector('.skinprev .rn'); const frame = document.querySelector('.sp-frame').getBoundingClientRect(); const sub = document.querySelector('.sp-sub').getBoundingClientRect(); const x = document.querySelector('#sp-x').getBoundingClientRect(); const doc = document.documentElement; return { fit: getComputedStyle(img).objectFit, lines: rn.getClientRects().length, sw: rn.scrollWidth, cw: rn.clientWidth, color: getComputedStyle(rn).color, docSW: doc.scrollWidth, docCW: doc.clientWidth, dw: img.clientWidth, dh: img.clientHeight, nw: img.naturalWidth, nh: img.naturalHeight, vw: innerWidth, vh: innerHeight, fw: frame.width, frameT: frame.top, frameB: frame.bottom, subTop: sub.top, xBottom: x.bottom }; })()`);
    assert(wide.fit === 'contain' && wide.lines === 1 && lum(wide.color) > 0.75 && wide.sw <= wide.cw + 1, '390px large preview name stays one bright line');
    assert(Math.abs(wide.dw / wide.dh - wide.nw / wide.nh) < 0.04 && wide.docSW <= wide.docCW + 1, '390px art is contained without horizontal overflow');
    assert(wide.dw >= wide.vw * 0.8 && wide.fw >= wide.vw * 0.9, '390px preview card fills most of the width (art ' + Math.round(wide.dw) + ', frame ' + Math.round(wide.fw) + ')');
    assert(wide.frameT >= 0 && wide.subTop >= wide.frameB - 1 && wide.xBottom <= wide.vh + 1, '390px caption and 關閉 stay on screen');
    await cdp.shot('skin-preview-merlin-390');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await sleep(40);
    const hi = await cdp.eval(`(() => { const img = document.querySelector('.skinprev img'); const frame = document.querySelector('.sp-frame').getBoundingClientRect(); const x = document.querySelector('#sp-x').getBoundingClientRect(); return { dpr: window.devicePixelRatio, dw: img.clientWidth, fw: frame.width, frameT: frame.top, xBottom: x.bottom, vw: innerWidth, vh: innerHeight }; })()`);
    assert(hi.dpr === 3 && hi.dw >= hi.vw * 0.8 && hi.fw >= hi.vw * 0.9 && hi.dw > 240, '3× screen keeps the large card instead of the 160px cap (art ' + Math.round(hi.dw) + ')');
    assert(hi.frameT >= 0 && hi.xBottom <= hi.vh + 1, '3× preview keeps 關閉 on screen');
    await size(390, 844);
    await cdp.eval(`document.querySelector('#sp-eq').click()`);
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { const toast = document.querySelector('#toast'); if (toast && /已換上：梅林 · 日常便服/.test(toast.textContent)) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 4000); })`);
    const equipped = await cdp.eval(`(() => ({ toast: document.querySelector('#toast').textContent, sel: document.querySelector('.skin[data-r="merlin"][data-s="casual"]').classList.contains('sel'), btn: document.querySelector('#sp-eq').textContent, dis: document.querySelector('#sp-eq').disabled, classic: document.querySelector('.skin[data-r="merlin"][data-s="classic"]').classList.contains('sel') }))()`);
    assert(/已換上：梅林 · 日常便服/.test(equipped.toast), 'equip success message stays explicit');
    assert(equipped.sel && !equipped.classic && equipped.dis && equipped.btn === '使用中', '換上 equips only that skin');

    // Reduced motion: preview still shows the name, no animation on the overlay.
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    const motion = await cdp.eval(`(() => { const ov = document.querySelector('.skinprev'); const cs = getComputedStyle(ov); return { anim: cs.animationName, text: ov.querySelector('.rn').textContent }; })()`);
    assert(motion.anim === 'none' && motion.text === '梅林', 'reduced motion keeps a still preview with the role name');

    // Every role and skin in this preview: full master file, a large card, rim, good and evil.
    await cdp.eval(`document.querySelector('#sp-x').click()`);
    const audit = await cdp.eval(`(async () => {
      const evil = { assassin:1, morgana:1, mordred:1, oberon:1, minion:1, lancelot_evil:1, sorcerer_evil:1, liar:1 };
      const tiles = [...document.querySelectorAll('.skin[data-a="skin"]')];
      const out = [];
      for (const tile of tiles) {
        tile.click();
        const img = document.querySelector('.skinprev img');
        if (img && img.decode) { try { await img.decode(); } catch (e) {} }
        const frame = document.querySelector('.sp-frame');
        const rn = document.querySelector('.skinprev .rn');
        const en = document.querySelector('.skinprev .en');
        const sub = document.querySelector('.sp-sub');
        const fr = frame.getBoundingClientRect();
        const ir = img.getBoundingClientRect();
        const rr = rn.getBoundingClientRect();
        const er = en ? en.getBoundingClientRect() : null;
        out.push({
          role: tile.dataset.r, skin: tile.dataset.s,
          src: img.getAttribute('src'), nw: img.naturalWidth, nh: img.naturalHeight,
          dw: img.clientWidth, dh: img.clientHeight, dpr: window.devicePixelRatio,
          vw: window.innerWidth, vh: window.innerHeight, fw: fr.width, frameTop: fr.top, frameBottom: fr.bottom,
          subTop: sub.getBoundingClientRect().top,
          eqTop: document.querySelector('#sp-eq').getBoundingClientRect().top,
          xBottom: document.querySelector('#sp-x').getBoundingClientRect().bottom,
          side: frame.classList.contains('evil') ? 'evil' : (frame.classList.contains('good') ? 'good' : ''),
          want: evil[tile.dataset.r] ? 'evil' : 'good',
          pad: parseFloat(getComputedStyle(frame).paddingTop),
          corners: frame.querySelectorAll('.sp-c').length,
          lines: rn.getClientRects().length, enLines: en ? en.getClientRects().length : 1,
          nameIn: rr.left >= fr.left - 1 && rr.right <= fr.right + 1 && rr.top >= fr.top - 1 && rr.bottom <= fr.bottom + 1,
          enIn: !er || (er.left >= fr.left - 1 && er.right <= fr.right + 1),
          inset: ir.left >= fr.left + 8 && ir.top >= fr.top + 8 && ir.right <= fr.right - 8 && ir.bottom <= fr.bottom - 8,
          eq: document.querySelector('#sp-eq').textContent, x: document.querySelector('#sp-x').textContent,
          sub: sub.textContent
        });
        document.querySelector('#sp-x').click();
      }
      return out;
    })()`, 120000);
    assert(audit.length >= 40, 'preview audit covers every skin tile (' + audit.length + ')');
    const seen = new Set(audit.map(x => x.role));
    assert(seen.size === 16 && seen.has('sorcerer_good') && seen.has('sorcerer_evil') && seen.has('lancelot_good') && seen.has('lancelot_evil') && seen.has('pastor') && seen.has('troublemaker') && seen.has('liar') && [...seen].every(r => audit.some(x => x.role === r)), 'preview audit includes every roster role');
    assert(audit.some(x => x.side === 'good') && audit.some(x => x.side === 'evil'), 'preview frame has good and evil variants');
    for (const row of audit) {
      const master = row.skin === 'classic2' || row.role === 'sorcerer_good' || row.role === 'sorcerer_evil' || row.role === 'pastor' || row.role === 'troublemaker' || row.role === 'liar';
      assert(row.src.startsWith('/img/') && /\/[^/]+\.webp(\?v=[12])?$/.test(row.src) && !row.src.includes('_t.'), row.role + '/' + row.skin + ' uses the full file (' + row.src + ')');
      if (row.skin === 'classic2') assert(row.src === '/img/' + row.role + '_classic2.webp?v=1', row.role + ' classic2 cache path (' + row.src + ')');
      else if (row.role === 'sorcerer_good' || row.role === 'sorcerer_evil') assert(row.src.includes('?v=2') && !row.src.includes('classic2'), row.role + '/' + row.skin + ' keeps the sorcerer cache query (' + row.src + ')');
      else if (row.role === 'liar' || row.role === 'troublemaker') assert(row.src === '/img/' + row.role + '.webp?v=1', row.role + '/' + row.skin + ' uses the original card (' + row.src + ')');
      else if (row.role === 'pastor') assert(row.src === '/img/pastor.webp', row.role + '/' + row.skin + ' uses the original card (' + row.src + ')');
      else assert(!row.src.includes('?v='), row.role + '/' + row.skin + ' cache query matches the art (' + row.src + ')');
      assert(row.nw === (master ? 864 : 480) && row.nh === (master ? 1152 : 640), row.role + '/' + row.skin + ' bitmap is the stored master (' + row.nw + '×' + row.nh + ')');
      assert(row.dw >= row.vw * 0.8 && row.fw >= row.vw * 0.9, row.role + '/' + row.skin + ' card fills most of the width (art ' + Math.round(row.dw) + ', frame ' + Math.round(row.fw) + ')');
      assert(row.frameTop >= 0 && row.subTop >= row.frameBottom - 1 && row.eqTop >= row.subTop - 1 && row.xBottom <= row.vh + 1, row.role + '/' + row.skin + ' keeps the caption and buttons on screen');
      assert(Math.abs(row.dw / row.dh - 480 / 640) < 0.04, row.role + '/' + row.skin + ' keeps card proportions');
      assert(row.side === row.want && row.pad >= 12 && row.corners === 4 && row.inset, row.role + '/' + row.skin + ' sits in a ' + row.want + ' card frame');
      assert(row.lines === 1 && row.enLines === 1 && row.nameIn && row.enIn, row.role + '/' + row.skin + ' name stays inside the card');
      assert(row.x === '關閉' && row.eq && row.sub.includes('·'), row.role + '/' + row.skin + ' keeps the subtitle and 關閉');
    }
    assert(audit.every(x => x.x === '關閉' && x.eq && x.sub.includes('·')), 'preview keeps 換上/關閉 and the skin subtitle');

    // Evil card at both phone widths, same large frame as 梅林.
    await cdp.eval(`document.querySelector('#toast').classList.add('hidden')`);
    await size(390, 844);
    await cdp.eval(`document.querySelector('.skin[data-r="assassin"][data-s="classic"]').click()`);
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { const img = document.querySelector('.skinprev img'); if (img && img.naturalWidth) { clearInterval(t); r(1); } }, 30); setTimeout(() => r(0), 4000); })`);
    await cdp.shot('skin-preview-assassin-390');
    await size(375, 812);
    await sleep(80);
    const evil = await cdp.eval(`(() => { const img = document.querySelector('.skinprev img'); const frame = document.querySelector('.sp-frame'); const fr = frame.getBoundingClientRect(); const x = document.querySelector('#sp-x').getBoundingClientRect(); return { side: frame.className, dw: img.clientWidth, fw: fr.width, frameT: fr.top, xBottom: x.bottom, vw: innerWidth, vh: innerHeight, src: img.getAttribute('src') }; })()`);
    assert(evil.side.includes('evil') && evil.src.includes('/img/assassin.webp') && !evil.src.includes('_t.'), 'assassin preview uses the full master');
    assert(evil.dw >= evil.vw * 0.8 && evil.fw >= evil.vw * 0.9 && evil.frameT >= 0 && evil.xBottom <= evil.vh + 1, '375px evil card is just as large and keeps 關閉 on screen');
    await cdp.shot('skin-preview-assassin-375');
    await cdp.eval(`document.querySelector('#sp-x').click()`);
    await size(390, 844);

    // Every role's full-card caption (rules peek uses the same face) stays one light line.
    await cdp.eval(`document.querySelector('#backBtn').click()`);
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-v="rules"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 4000); })`);
    await cdp.eval(`document.querySelector('[data-v="rules"]').click()`);
    await cdp.eval(`new Promise(r => setTimeout(r, 200))`);
    await cdp.eval(`document.querySelector('[data-a="rtab"][data-v="sides"]').click()`);
    await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelectorAll('.rolecell').length === 14) { clearInterval(t); r(1); } }, 30); setTimeout(() => r(0), 3000); })`);
    const cells = await cdp.eval(`(() => [...document.querySelectorAll('.rolecell b')].map(b => { const cs = getComputedStyle(b); const card = b.closest('.rolecell').getBoundingClientRect(); const r = b.getBoundingClientRect(); return { text: b.textContent, lines: b.getClientRects().length, color: cs.color, size: parseFloat(cs.fontSize), sw: b.scrollWidth, cw: b.clientWidth, l: r.left, right: r.right, cardL: card.left, cardR: card.right }; }))()`);
    assert(cells.length === 14, 'rules grid shows every roster role once');
    for (const c of cells) {
      assert(c.lines === 1 && c.sw <= c.cw + 1 && c.l >= c.cardL - 1 && c.right <= c.cardR + 1, 'grid 「' + c.text + '」is one unclipped line');
      assert(lum(c.color) > 0.75 && c.size >= 14, 'grid 「' + c.text + '」is bright (' + c.color + ', ' + c.size + 'px)');
    }
    console.log('ALL SKIN NAME CHECKS PASSED');
  } finally {
    chrome.kill('SIGKILL');
    srv.kill('SIGKILL');
  }
})().catch(e => { console.error(e); process.exit(1); });
