// In-rules demonstrations of live role cards, Lady, Excalibur, Lancelot,
// sorcerer magic, and the unfaithful-servant night view / assassination.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 38100 + (process.pid % 700);
const CDP_PORT = 48100 + (process.pid % 700);
const APP = 'http://127.0.0.1:' + PORT + '/';
const ROOT = path.join(__dirname, '..');
const DATA = '/tmp/av-rules-demo-' + process.pid;
const ART = (process.env.OUT || '/workspace/avalon-artifacts');
fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(ART, { recursive: true });
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const appSrc = fs.readFileSync(path.join(ROOT, 'public/app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public/index.html'), 'utf8');

assert(html.includes('style.css?v=107') && html.includes('app.js?v=110'), 'style cache is 107 and app cache is 110');
assert(!html.includes('style.css?v=106') && !html.includes('style.css?v=105') && !html.includes('style.css?v=104') && !html.includes('style.css?v=103') && !html.includes('app.js?v=109') && !html.includes('app.js?v=108') && !html.includes('app.js?v=107'), 'previous caches are not reused');
assert(html.includes('review.js?v=4') && html.includes('voice.js?v=5'), 'review and voice caches stay put');
assert(appSrc.includes('function rulesLadyDemo') && appSrc.includes('data-lady-view') && appSrc.includes('lady-reveal'), 'lady demo is in the rules helpers');
assert(appSrc.includes('data-sword-view="holder"') && appSrc.includes('data-sword-view="room"') && appSrc.includes('不再計入魔法'), 'sword demo keeps the original card private and drops magic from the count');
assert(appSrc.includes('data-lance-deck') && appSrc.includes("rulesFaces(['lancelot_good', 'lancelot_evil'])"), 'lancelot demo has both role cards and the swap deck');
assert(appSrc.includes('rulesQuestPopup(false, who)') && appSrc.includes('data-magic-board'), 'sorcerer demo reuses the mission popup and the public count');
assert(appSrc.includes('data-night=') && appSrc.includes('data-uf-branch'), 'unfaithful demo has the night view and the assassination branch');
assert(appSrc.includes("rulesDemo('quest-good'") && appSrc.includes("rulesDemo('round-vote'") && appSrc.includes("rulesDemo('identity'") && appSrc.includes('rulesMerlinSlay'), 'core pages gain identity, vote, mission, and assassination demos');
assert(appSrc.includes('questAskHtml(g, me)') && appSrc.includes('voteAskHtml({ round, team }, roster)'), 'demos call the live vote and mission builders');
const demoPick = appSrc.slice(appSrc.indexOf("if (rd === 'qpick')"), appSrc.indexOf("if (rd === 'lady')"));
assert(demoPick.includes('aria-disabled') && demoPick.includes('locked') && !demoPick.includes('toast') && !demoPick.includes('你只能出') && !appSrc.includes('不可按'), 'the rules demo reuses the fail card with no 不可按 label and a silent tap');
const cssSrc = fs.readFileSync(path.join(ROOT, 'public/style.css'), 'utf8');
assert(!appSrc.includes('點擊卡片翻開') && !appSrc.includes('點擊查看陣營') && !appSrc.includes('👉'), 'click-card hint text is gone');
assert(!appSrc.includes('class="hint"'), 'identity and lady backs have no hint overlay');
assert(!cssSrc.includes('.flip .back .hint') && !cssSrc.includes('.face.back .hint') && !cssSrc.includes('@keyframes blink'), 'unused click-hint styles are gone');
const grid = appSrc.slice(appSrc.indexOf("case 'sides'"), appSrc.indexOf("case 'knows'"));
assert(grid.includes('ROSTER.map') && grid.includes('data-a="rolepeek"'), '陣營 grid is still the roster peek');
assert(!grid.includes('lancelot_good'), '蘭斯洛特 stays out of the 陣營 grid');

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
    const dest = path.join(ART, name + '.png');
    fs.writeFileSync(dest, buf);
    console.log('shot', dest);
    return dest;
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
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/chrome-rules-demo-' + process.pid, 'about:blank',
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
    const setSize = (w, h) => cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 2, mobile: true });
    try { await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 47, left: 0, bottom: 34, right: 0 } }); } catch (e) {}

    const click = async (sel) => {
      const ok = await cdp.eval(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return 0; el.click(); return 1; })()`);
      assert(ok === 1, 'clicked ' + sel);
      await sleep(50);
    };
    const openTab = async (tab) => {
      await click(`.rules-shell .tabs button[data-v="${tab}"]`);
      const got = await cdp.eval(`document.querySelector('.rules-shell .tabs button.sel').dataset.v`);
      assert(got === tab, 'tab is ' + tab + ' (' + got + ')');
    };
    const openRules = async () => {
      await cdp.send('Page.navigate', { url: APP });
      const ready = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-a="go"][data-v="rules"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
      assert(ready === 1, 'home is ready');
      await click('[data-a="go"][data-v="rules"]');
      const shown = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('.rules-pager') && document.querySelector('[data-demo="lady"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
      assert(shown === 1, 'rules demos are mounted');
    };
    const widen = async (sel) => {
      const need = await cdp.eval(`(() => {
        const nodes = [...document.querySelectorAll(${JSON.stringify(sel)})];
        const page = nodes[0].closest('.rules-page');
        page.scrollTop = Math.max(0, nodes[0].offsetTop - 8);
        const bottom = Math.max(...nodes.map(el => el.getBoundingClientRect().bottom));
        return Math.ceil(bottom + 20);
      })()`);
      if (need > 812) {
        await setSize(375, Math.min(1500, need));
        await sleep(80);
        await cdp.eval(`(() => {
          const nodes = [...document.querySelectorAll(${JSON.stringify(sel)})];
          const page = nodes[0].closest('.rules-page');
          page.scrollTop = Math.max(0, nodes[0].offsetTop - 8);
        })()`);
        await sleep(40);
      }
    };

    await setSize(375, 812);
    await openRules();

    const wide = await cdp.eval(`(() => [...document.querySelectorAll('.rules-page')].filter(p => p.scrollWidth > p.clientWidth + 1).map(p => p.dataset.tab + ':' + p.scrollWidth + '>' + p.clientWidth))()`);
    assert(!wide.length, '375 demos do not overflow their page (' + wide.join(',') + ')');
    const overviewRoom = await cdp.eval(`(() => { const p = document.querySelector('.rules-page[data-tab="overview"]'); return p.scrollHeight - p.clientHeight; })()`);
    assert(overviewRoom <= 18, 'overview stays one screen (' + overviewRoom + ')');
    assert(await cdp.eval(`!document.querySelector('.rules-page[data-tab="overview"] .rules-demo')`), 'overview has no extra demo');

    await openTab('ext');
    let lady = await cdp.eval(`(() => { const d = document.querySelector('[data-demo="lady"]'); return { ask: !!d.querySelector('[data-actconf="lady"]'), text: d.innerText, kicker: d.querySelector('.rules-demo-kicker').textContent }; })()`);
    assert(lady.ask && lady.text.includes('查驗這位騎士') && lady.text.includes('只有你會看到陣營'), 'lady demo opens on the inspect confirm');
    assert(lady.kicker.includes('示範'), 'lady demo is labeled 示範');
    await click('[data-demo="lady"] [data-v="evil"]');
    const evil = await cdp.eval(`(() => {
      const card = document.querySelector('[data-demo="lady"] [data-lady-view="inspector"] .rc');
      const art = card.querySelector('.art');
      const cs = getComputedStyle(art);
      return { cls: card.className, side: card.closest('[data-lady-side]').dataset.ladySide, blend: cs.backgroundBlendMode, bg: cs.backgroundColor, text: card.innerText, src: art.style.backgroundImage };
    })()`);
    assert(evil.cls.includes('evil') && evil.cls.includes('lady-reveal') && !evil.cls.includes('good'), 'evil lake result uses the crimson reveal card (' + evil.cls + ')');
    assert(evil.blend === 'multiply' && /255,\s*42,\s*62/.test(evil.bg), 'evil lake art is multiplied by crimson (' + evil.blend + ' ' + evil.bg + ')');
    assert(evil.text.includes('壞人陣營') && evil.src.includes('/img/lady.webp'), 'evil result names 壞人陣營 on the lake picture');
    const ladyHint = await cdp.eval(`(() => { const d = document.querySelector('[data-demo="lady"]'); return { hint: !!d.querySelector('.hint'), text: d.innerHTML.includes('點擊查看陣營') || d.innerHTML.includes('點擊卡片翻開') }; })()`);
    assert(!ladyHint.hint && !ladyHint.text, 'the lady rules demo has no click-card hint');
    await click('[data-demo="lady"] [data-v="good"]');
    const good = await cdp.eval(`(() => {
      const card = document.querySelector('[data-demo="lady"] [data-lady-view="inspector"] .rc');
      const art = card.querySelector('.art');
      return { cls: card.className, blend: getComputedStyle(art).backgroundBlendMode, text: card.innerText };
    })()`);
    assert(good.cls.includes('good') && good.cls.includes('lady-reveal') && !good.cls.includes('evil') && good.blend === 'normal' && good.text.includes('好人陣營'), 'good lake result stays blue (' + good.cls + ' ' + good.blend + ')');
    await click('[data-demo="lady"] [data-v="room"]');
    const room = await cdp.eval(`(() => {
      const d = document.querySelector('[data-demo="lady"]');
      const pub = d.querySelector('[data-lady-view="room"]');
      return { reveal: !!d.querySelector('.lady-reveal'), text: pub ? pub.innerText : '', camp: /好人陣營|壞人陣營/.test(pub ? pub.innerText : 'x') };
    })()`);
    assert(room.text.includes('桂妮薇') && room.text.includes('凱') && !room.reveal && !room.camp, 'other players only see who was inspected (' + room.text + ')');
    await click('[data-demo="lady"] [data-v="evil"]');
    await widen('[data-demo="lady"]');
    await cdp.shot('rules-demo-375-lady');

    await setSize(375, 812);
    await openRules();
    await openTab('ext');
    await click('[data-demo="sword"] [data-v="magic"]');
    const magicSword = await cdp.eval(`(() => {
      const hold = document.querySelector('[data-sword-view="holder"]');
      const pub = document.querySelector('[data-sword-view="room"]');
      return { hold: hold.innerText, pub: pub.innerText, orig: hold.dataset.swordOriginal };
    })()`);
    assert(magicSword.orig === 'magic' && magicSword.hold.includes('凱') && magicSword.hold.includes('魔法') && magicSword.hold.includes('不再計入魔法'), 'only the sword holder sees that the card was magic');
    assert(!magicSword.pub.includes('凱') && !magicSword.pub.includes('原本') && magicSword.pub.includes('0 張魔法'), 'the room sees the magic card leave the count (' + magicSword.pub + ')');
    await click('[data-demo="sword"] [data-v="success"]');
    const plainSword = await cdp.eval(`(() => {
      const hold = document.querySelector('[data-sword-view="holder"]');
      const pub = document.querySelector('[data-sword-view="room"]');
      return { hold: hold.innerText, pub: pub.innerText };
    })()`);
    assert(plainSword.hold.includes('成功') && plainSword.hold.includes('已被你翻轉') && !plainSword.pub.includes('凱'), 'a plain flip is private and the room is not told who');
    await click('[data-demo="sword"] [data-v="give"]');
    const give = await cdp.eval(`document.querySelector('[data-demo="sword"]').innerText`);
    assert(give.includes('把劍交給一位隊員') && give.includes('交給凱') && give.includes('亞瑟'), 'giving the sword uses the team-pick popup');
    await click('[data-demo="sword"] [data-v="magic"]');
    await widen('[data-demo="sword"]');
    await cdp.shot('rules-demo-375-excalibur');

    await setSize(375, 812);
    await openRules();
    await openTab('ext');
    const deck = await cdp.eval(`(() => [...document.querySelectorAll('[data-demo="lance"] [data-lance]')].map(b => b.dataset.lance))()`);
    assert(deck.length === 5 && deck.filter(k => k === 'switch').length === 2, 'five loyalty cards, two are 互換 (' + deck.join(',') + ')');
    const faces = await cdp.eval(`(() => [...document.querySelectorAll('[data-demo="lance"] [data-role]')].map(el => ({ role: el.dataset.role, side: (el.querySelector('.rc') || {}).className || '', src: (el.querySelector('.art') || {}).style.backgroundImage || '' })))()`);
    assert(faces.length === 2 && faces[0].role === 'lancelot_good' && faces[0].side.includes('good') && faces[1].role === 'lancelot_evil' && faces[1].side.includes('evil'), 'both Lancelot cards use the original art (' + JSON.stringify(faces) + ')');
    assert(faces.every(f => f.src.includes('/img/lancelot_') && !f.src.includes('classic2')), 'lancelot art is the classic original');
    const sw = deck.indexOf('switch');
    await click(`[data-demo="lance"] [data-v="${sw}"]`);
    const drawn = await cdp.eval(`(() => { const el = document.querySelector('[data-lance-public]'); return { card: el.dataset.lanceCard, text: el.innerText }; })()`);
    assert(drawn.card === 'switch' && drawn.text.includes('陣營互換') && drawn.text.includes('所有人公開'), 'the loyalty draw is public (' + drawn.text + ')');
    await widen('[data-demo="lance"]');
    await cdp.shot('rules-demo-375-lancelot');

    await setSize(375, 812);
    await openRules();
    await openTab('sorcerer');
    const sorc = await cdp.eval(`(() => {
      const d = document.querySelector('[data-demo="sorc"]');
      const roles = [...d.querySelectorAll('[data-role]')].map(el => ({ role: el.dataset.role, side: el.querySelector('.rc').className, src: el.querySelector('.art').style.backgroundImage }));
      const q = d.querySelector('[data-sorc-quest]');
      return { roles, ok: !!q.querySelector('.qcard.ok'), magic: !!q.querySelector('.qcard.magic'), fail: !!q.querySelector('.qcard.ng'), text: q.innerText };
    })()`);
    assert(sorc.roles.map(r => r.role).join(',') === 'sorcerer_good,sorcerer_evil', 'both sorcerer cards are shown');
    assert(sorc.roles[0].side.includes('good') && sorc.roles[1].side.includes('evil'), 'good sorcerer is blue and evil sorcerer is red');
    assert(sorc.roles.every(r => r.src.includes('/img/sorcerer_') && !r.src.includes('classic2')), 'sorcerer art is the classic original');
    assert(sorc.ok && sorc.magic && !sorc.fail && sorc.text.includes('魔法') && !sorc.text.includes('不可按'), 'a sorcerer mission offers success and magic, with no fail card');
    await click('[data-demo="sorc"] [data-v="evil"]');
    const evilPick = await cdp.eval(`(() => { const q = document.querySelector('[data-sorc-quest]'); return { fail: !!q.querySelector('.qcard.ng'), text: q.innerText }; })()`);
    assert(!evilPick.fail && evilPick.text.includes('壞人陣營術士'), 'the evil sorcerer also cannot play fail');
    await click('[data-demo="sorc"] .qcard.magic');
    const picked = await cdp.eval(`document.querySelector('[data-demo="sorc"] [data-qpick-status]').textContent`);
    assert(picked.includes('魔法'), 'picking magic stays inside the demo (' + picked + ')');
    await click('[data-demo="sorc"] [data-v="odd"]');
    const odd = await cdp.eval(`(() => { const b = document.querySelector('[data-magic-board]'); return { base: b.dataset.base, odd: b.dataset.odd, result: b.dataset.result, magic: b.dataset.magic, text: b.innerText, names: /亞瑟|桂妮薇|高文|凱|貝德維爾/.test(b.innerText) }; })()`);
    assert(odd.base === 'ok' && odd.odd === '1' && odd.result === 'ng' && odd.magic === '1' && odd.text.includes('單數') && odd.text.includes('對調') && !odd.names, 'an odd magic count flips the result without naming anyone (' + odd.text + ')');
    await click('[data-demo="sorc"] [data-v="zero"]');
    const zero = await cdp.eval(`(() => { const b = document.querySelector('[data-magic-board]'); return { magic: b.dataset.magic, odd: b.dataset.odd, base: b.dataset.base, result: b.dataset.result, text: b.innerText }; })()`);
    assert(zero.magic === '0' && zero.odd === '0' && zero.base === 'ng' && zero.result === 'ng' && zero.text.includes('包括零張') && zero.text.includes('不變'), 'zero magic is even and leaves the result (' + zero.text + ')');
    await click('[data-demo="sorc"] [data-v="guard"]');
    const guard = await cdp.eval(`(() => { const b = document.querySelector('[data-magic-board]'); return { two: b.dataset.two, fails: b.dataset.fails, base: b.dataset.base, result: b.dataset.result, text: b.innerText }; })()`);
    assert(guard.two === '1' && guard.fails === '1' && guard.base === 'ok' && guard.result === 'ng' && guard.text.includes('兩張失敗') && guard.text.includes('對調'), 'the protection round counts fails first, then odd magic flips it');
    await click('[data-demo="sorc"] [data-v="pick"]');
    await widen('[data-demo="sorc"]');
    await cdp.shot('rules-demo-375-sorcerer');

    await setSize(375, 812);
    await openRules();
    await openTab('unfaithful');
    const ufCard = await cdp.eval(`(() => { const el = document.querySelector('[data-demo="uf-card"] [data-role="unfaithful"]'); return { side: el.querySelector('.rc').className, text: el.innerText, src: el.querySelector('.art').style.backgroundImage }; })()`);
    assert(ufCard.side.includes('good') && !ufCard.side.includes('evil') && ufCard.text.includes('不忠僕從') && ufCard.src.includes('/img/unfaithful.webp'), 'the servant card is the good-camp original');
    const night = await cdp.eval(`(() => [...document.querySelectorAll('[data-demo="uf-night"] [data-night]')].map(el => ({ role: el.dataset.night, as: el.dataset.merlin, text: el.innerText })))()`);
    const by = Object.fromEntries(night.map(x => [x.role, x]));
    assert(by.unfaithful.as === 'evil' && by.unfaithful.text.includes('壞人') && by.unfaithful.text.includes('崔斯坦') && !by.unfaithful.text.includes('不忠僕從'), 'Merlin sees the servant as evil, not by role name');
    assert(by.mordred.as === 'hidden' && !by.mordred.text.includes('壞人'), 'Mordred stays hidden from Merlin');
    assert(by.morgana.as === 'evil' && by.assassin.as === 'evil' && by.percival.as === 'hidden', 'Merlin sees Morgana and the assassin, and not the loyal knights');
    const nightText = await cdp.eval(`document.querySelector('[data-demo="uf-night"]').innerText`);
    assert(!nightText.includes('不忠僕從'), 'the night demo does not print the servant role onto the ring');
    const covered = await cdp.eval(`(() => {
      const seats = [...document.querySelectorAll('[data-demo="uf-night"] .ks')];
      const hit = [];
      for (const a of seats) {
        const name = a.querySelector('.kn');
        if (!name) continue;
        const nr = name.getBoundingClientRect();
        if (nr.width < 8) hit.push('narrow ' + name.textContent);
        for (const b of seats) {
          if (a === b) continue;
          const fr = b.querySelector('.kc').getBoundingClientRect();
          const ox = Math.min(nr.right, fr.right) - Math.max(nr.left, fr.left);
          const oy = Math.min(nr.bottom, fr.bottom) - Math.max(nr.top, fr.top);
          if (ox > 2 && oy > 2) hit.push(name.textContent.trim());
        }
      }
      return hit;
    })()`);
    assert(!covered.length, 'night-view names are not covered (' + covered.join(',') + ')');
    await click('[data-demo="uf-hunt"] [data-v="miss"]');
    const miss = await cdp.eval(`(() => { const b = document.querySelector('[data-uf-branch="miss"]'); return b ? b.innerText : ''; })()`);
    assert(miss.includes('指認未中') && miss.includes('人選不會公開') && miss.includes('刺殺這位騎士') && !miss.includes('高文'), 'a miss keeps the guess private (' + miss + ')');
    await click('[data-demo="uf-hunt"] [data-v="hit"]');
    const hit = await cdp.eval(`document.querySelector('[data-uf-branch="hit"]').innerText`);
    assert(hit.includes('指認正確') && hit.includes('崔斯坦') && hit.includes('不參與討論') && hit.includes('直接由他開刀') && hit.includes('刺殺這位騎士'), 'a hit makes the servant assassinate at once');
    await click('[data-demo="uf-hunt"] [data-v="skip"]');
    const skip = await cdp.eval(`document.querySelector('[data-uf-branch="skip"]').innerText`);
    assert(skip.includes('跳過指認') && skip.includes('直接進行刺殺') && skip.includes('刺殺這位騎士') && !skip.includes('高文'), 'skipping goes straight to the Merlin assassination');
    await widen('[data-demo="uf-card"], [data-demo="uf-night"]');
    await cdp.shot('rules-demo-375-unfaithful');

    await setSize(375, 812);
    await openRules();
    await openTab('quest');
    const mission = await cdp.eval(`(() => {
      const d = document.querySelector('[data-demo="quest-good"]');
      const locked = d.querySelector('.qcard.ng');
      return { ok: !!d.querySelector('.qcard.ok'), locked: locked.classList.contains('locked'), aria: locked.getAttribute('aria-disabled'), badge: locked.querySelector('.qlock') ? locked.querySelector('.qlock').textContent : '', pill: /不可按/.test(d.innerText || ''), note: (d.querySelector('.qpick-note') || {}).textContent || '', label: d.querySelector('.rules-demo-kicker').textContent };
    })()`);
    assert(mission.ok && mission.locked && mission.aria === 'true' && !mission.badge && !mission.pill && mission.note.includes('你只能出「成功」') && mission.label.includes('示範'), 'a good player sees Failure locked, with no 不可按 pill');
    const before = await cdp.eval(`document.querySelector('[data-demo="quest-good"] [data-qpick-status]').textContent`);
    await click('[data-demo="quest-good"] .qcard.ng');
    const afterFail = await cdp.eval(`(() => { const t = document.querySelector('#toast'); return { toast: t && !t.classList.contains('hidden') ? t.textContent : '', status: document.querySelector('[data-demo="quest-good"] [data-qpick-status]').textContent }; })()`);
    assert(!afterFail.toast && afterFail.status === before, 'the locked fail card does nothing (' + JSON.stringify(afterFail) + ')');
    await click('[data-demo="quest-good"] .qcard.ok');
    const status = await cdp.eval(`document.querySelector('[data-demo="quest-good"] [data-qpick-status]').textContent`);
    assert(status.includes('成功'), 'success is only a demo pick (' + status + ')');
    await cdp.eval(`document.querySelector('#toast').classList.add('hidden')`);
    await widen('[data-demo="quest-good"]');
    await cdp.shot('rules-demo-375-mission');

    await setSize(375, 812);
    await openRules();
    await openTab('round');
    await click('.rules-page[data-tab="round"] [data-a="demo"][data-v="1"]');
    await click('.rules-page[data-tab="round"] [data-a="demo"][data-v="1"]');
    const vote = await cdp.eval(`(() => {
      const d = document.querySelector('[data-demo="round-vote"]');
      if (!d) return null;
      return { text: d.innerText, pop: !!d.querySelector('.actpop-card'), live: !!d.querySelector('[data-a="vote"]'), names: [...d.querySelectorAll('.nm, .chip')].map(el => el.textContent.trim()) };
    })()`);
    assert(vote && vote.pop && vote.text.includes('是否同意此隊伍出任務') && vote.text.includes('贊成') && vote.text.includes('反對') && !vote.live, 'the round demo uses the live vote popup');
    assert(vote.text.includes('示範'), 'the vote demo is labeled 示範');
    const reveal = await cdp.eval(`(() => [...document.querySelectorAll('#dv .vc')].map(el => ({ seat: el.dataset.seat, name: (el.querySelector('.nm') || {}).textContent || '', yes: !!el.querySelector('.f.y') })))()`);
    assert(reveal.map(c => c.seat).join() === '1,2,3,4,5', 'rules vote cards follow seat order (' + reveal.map(c => c.seat).join() + ')');
    assert(reveal.map(c => c.name.trim()).join('|') === '1號 亞瑟|2號 桂妮薇|3號 高文|4號 凱|5號 貝德維爾', 'rules vote cards show seat and name (' + reveal.map(c => c.name.trim()).join('|') + ')');
    assert(reveal.map(c => c.yes ? 1 : 0).join() === '1,0,1,0,0', 'rules vote colors stay with each seat');

    await openTab('sides');
    const id = await cdp.eval(`(() => { const c = document.querySelector('[data-idcard="servant"]'); const page = document.querySelector('.rules-page[data-tab="sides"]'); return { side: c.querySelector('.rcard').className, name: c.querySelector('.rname').textContent, pill: c.querySelector('.teampill').textContent, hint: !!page.querySelector('.hint') || page.innerText.includes('點擊卡片翻開') }; })()`);
    assert(id.side.includes('good') && id.name.includes('忠臣') && id.pill === '藍方', 'the identity demo is the in-game card');
    assert(!id.hint, 'the identity rules demo has no click-card hint');
    const gridCount = await cdp.eval(`document.querySelectorAll('.rules-page[data-tab="sides"] .rolecell').length`);
    assert(gridCount >= 10, 'the camp grid is still there (' + gridCount + ')');

    await openTab('win');
    const slay = await cdp.eval(`document.querySelector('[data-demo="merlin-slay"]').innerText`);
    assert(slay.includes('示範') && slay.includes('刺殺這位騎士') && slay.includes('刺中梅林紅方勝'), 'the win page shows the Merlin assassination confirm');

    await setSize(390, 844);
    await openRules();
    const wide390 = await cdp.eval(`(() => [...document.querySelectorAll('.rules-page')].filter(p => p.scrollWidth > p.clientWidth + 1).map(p => p.dataset.tab))()`);
    assert(!wide390.length, '390 demos do not overflow (' + wide390.join(',') + ')');
    const rows = async (w) => {
      await setSize(w, 844);
      await sleep(60);
      return cdp.eval(`(() => {
        const seg = document.querySelector('[data-demo="sorc"] .rules-seg');
        const tops = new Set([...seg.children].map(b => Math.round(b.getBoundingClientRect().top)));
        const face = document.querySelector('[data-demo="sorc"] .rules-faces');
        return { rows: tops.size, faceTop: Math.round(face.getBoundingClientRect().top), cards: face.children.length };
      })()`);
    };
    await openTab('sorcerer');
    const at375 = await rows(375);
    const at390 = await rows(390);
    console.log('sorcerer seg rows', at375.rows, at390.rows);
    if (at375.rows !== at390.rows) {
      await widen('[data-demo="sorc"]');
      await cdp.shot('rules-demo-390-sorcerer');
    } else console.log('390 layout matches 375, no extra still');

    console.log('RULES DEMO TESTS PASSED');
    process.exit(0);
  } finally {
    stop();
  }
})().catch(e => { console.error('FAILED', e); process.exit(1); });
