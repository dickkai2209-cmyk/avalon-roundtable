// Stage 3 (online single-screen UI): anti-peek identity card, top phase
// countdown strip, fixed bottom action bar, collapsed team history,
// expedition badge and assassin crosshair on the round table.
// Source assertions plus a live-server check that the SERVED app.js carries
// the new UI (not just the local file).
'use strict';
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');
const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const kids = [];
const track = (p) => { kids.push(p); return p; };
function killAll() { for (const p of kids) { if (!p || !p.pid) continue; try { process.kill(-p.pid, 'SIGKILL'); } catch (e) { try { p.kill('SIGKILL'); } catch (e2) {} } } }
process.on('exit', killAll);
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
function get(url) {
  return new Promise((resolve, reject) => http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }).on('error', reject));
}

const appSrc = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const cssSrc = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
const indexSrc = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');

// 1. Anti-peek identity card: press-and-hold to view, release to mask —
//    ONLINE (mic on) only. Face-to-face (mic off) keeps the old click-to-flip
//    toggle: tap once to reveal, stays open.
assert(appSrc.includes("const peek = !!(S && S.settings && S.settings.mic === true)"), 'showRole splits peek (online) from click-to-flip (face-to-face)');
assert(appSrc.includes("f.addEventListener('pointerdown'"), 'role card reveals on pointerdown (press-and-hold) in online mode');
assert(appSrc.includes("['pointerup', 'pointerleave', 'pointercancel'].forEach"), 'role card masks again on release / pointer leave / cancel in online mode');
assert(appSrc.includes("window.addEventListener('blur', mask"), 'role card masks when the window loses focus in online mode');
assert(appSrc.includes('按住卡片查看身份牌'), 'role card cover explains press-and-hold in online mode');
assert(appSrc.includes("f.addEventListener('click', toggle)"), 'face-to-face mode keeps the old click-to-flip toggle');
assert(appSrc.includes('撳一下翻開身份牌'), 'role card cover explains tap-to-flip in face-to-face mode');
assert(appSrc.includes("f.setAttribute('tabindex', '0')"), 'role card is keyboard focusable');
assert(appSrc.includes("e.key === 'Enter'"), 'keyboard hold (Enter/Space) also reveals the card');

// 2. Top status strip: round, rejects, phase name, countdown from the
//    SERVER deadline (game.phaseEndsAt), ticked by a shared interval.
assert(appSrc.includes('function phaseClockHtml'), 'phaseClockHtml exists');
assert(appSrc.includes('data-deadline="${g.phaseEndsAt}"'), 'countdown uses the server deadline, not a local estimate');
assert(appSrc.includes('PHASE_LABELS'), 'phase names are labelled (night/team/vote/quest/assassin/end)');
assert(appSrc.includes('function tickPhaseClock'), 'shared phase countdown ticker exists');
assert(appSrc.includes('setInterval(tickPhaseClock, 500)'), 'ticker runs on a 500ms interval');
assert(appSrc.includes("S.settings.mic !== true"), 'countdown strip only appears in online (mic on) games');
assert(cssSrc.includes('.phasebar'), 'phasebar CSS exists');
assert(cssSrc.includes('.phase-time.urgent'), 'countdown turns red under 10 seconds');

// 2b. Black cat "懷疑眼神" bubble shows with a distinctive 👀 (display-only:
//    the server bubble value stays exactly '懷疑眼神', see test/companions.js).
assert(appSrc.includes("const bubText = (t) => t === '懷疑眼神' ? '👀 懷疑眼神' : t;"), 'seat bubbles map 懷疑眼神 to 👀 懷疑眼神 for display');
assert(appSrc.includes('esc(bubText(lastBub.text))'), 'the in-room seat bubble renders through the display map');
assert(appSrc.includes('data-t="懷疑眼神">👀 懷疑眼神</button>'), 'the room-tools chip shows 👀 but still sends the plain server value');
const uiSrc = fs.readFileSync(path.join(ROOT, 'public', 'companions-ui.js'), 'utf8');
assert(uiSrc.includes("function bubbleText(t) { return t === '懷疑眼神' ? '👀 懷疑眼神' : t; }"), 'companions-ui exposes the same display map');
assert(uiSrc.includes('esc(blurbText(meta.blurb))'), 'the black cat skill blurb shows 👀 懷疑眼神');

// 2c. GM free pulls and buys: the server charges GM 0 (see test/companions.js),
//    so the shop must show the free price and never grey GM out for a low
//    shown balance. The pull's client-side coin check already skips GM.
assert(uiSrc.includes("econ.gm ? 'GM 免費' : '500 金幣'"), 'single pull shows GM 免費 for GM');
assert(uiSrc.includes("econ.gm ? 'GM 免費 · 必得SR+' : '4,500 金幣"), 'ten pull shows GM 免費 for GM');
assert(uiSrc.includes('const afford = econ.gm || bal >= it.cost;'), 'shop cards always afford for GM');
assert(uiSrc.includes("econ.gm ? 'GM 免費' : comma(it.cost)"), 'shop card price shows GM 免費 for GM');
assert(uiSrc.includes("價格：GM 免費"), 'buy confirm shows GM 免費 for GM');
assert(uiSrc.includes('!econ.gm && econ.coins < cost'), 'pull coin check is skipped for GM');

// 2d. GM console in settings: the settings sheet waits for the session
//    restore (account is null until /api/me returns, so a GM opening
//    settings right after load would otherwise see no GM rows), lists a
//    GM-only GM 控制台 row, and the console view is wired as a browsing
//    view with free-pull buttons reusing the shop pull handler.
assert(appSrc.includes('await ensureSession();'), 'settings waits for the session restore before rendering rows');
assert(appSrc.includes('data-a="gmconsole"'), 'settings lists a GM 控制台 row for GM');
assert(appSrc.includes("case 'gmconsole': return go('gmconsole');"), 'GM console row opens the console view');
assert(appSrc.includes("|| v === 'gmconsole'"), 'GM console is a browsing view (no kick back to the room)');
assert(appSrc.includes("gmconsole: 'GM 控制台'"), 'GM console has a top-bar title');
assert(appSrc.includes("view === 'gmconsole'"), 'GM console view renders');
assert(appSrc.includes('function gmConsoleHtml()'), 'GM console page exists');
assert(appSrc.includes('data-a="petact" data-op="pull" data-count="10"'), 'GM console offers the free ten-pull');
assert(appSrc.includes("e.gm ? '∞'"), 'currency pills show ∞ for GM');

// 2e. Companions pages (pets / bag) render their own currency bar at the
//    top of the page, not the main top bar — it must show ∞ for GM too
//    (same rule as currencyPills), while non-GM players still see their
//    real stored balance.
assert(uiSrc.includes("const coins = econ.gm ? '∞' : comma(econ.coins);"), 'companions pills show ∞ coins for GM, real balance otherwise');
assert(uiSrc.includes("const gems = econ.gm ? '∞' : comma(econ.diamonds);"), 'companions pills show ∞ diamonds for GM, real balance otherwise');

// 2f. GM evolution is free (coins and shards, see test/companions.js):
//    the evolve preview must treat the coin / shard requirements as met
//    for GM, show GM 免費 instead of the stored balance, and never disable
//    the confirm button for a GM short on coins or shards. Level and
//    intimacy requirements are unchanged for everyone.
assert(uiSrc.includes('const isGm = !!(econ && econ.gm);'), 'evolve preview reads the GM flag');
assert(uiSrc.includes('okCoins = isGm || (econ.coins || 0) >= s.coins'), 'evolve preview coin requirement is met for GM');
assert(uiSrc.includes('okShards = isGm || haveShards >= s.shards'), 'evolve preview shard requirement is met for GM');
assert(uiSrc.includes("金幣 ${isGm ? 'GM 免費' : comma(s.coins)}"), 'evolve preview shows GM 免費 for the coin cost');
assert(uiSrc.includes("碎片 ${isGm ? 'GM 免費' : s.shards + ' 塊'}"), 'evolve preview shows GM 免費 for the shard cost');
assert(uiSrc.includes('(isGm || (econ.coins || 0) >= first.coins) && (isGm || haveShards >= first.shards)'), 'evolve confirm is not disabled for GM by coins or shards');

// 3. Night phase has a panel (online games start in night, 15s).
assert(appSrc.includes("g.phase === 'night'"), 'gameHtml handles the night phase');
assert(appSrc.includes('查看我的身份牌'), 'night panel offers a way back to the identity card');

// 4. Fixed bottom action bar: submit team / confirm assassinate / mic toggle.
assert(appSrc.includes('function gamebarHtml'), 'gamebarHtml exists');
assert(appSrc.includes('data-a="propose">提交出征隊伍'), 'bottom bar submits the expedition team');
assert(appSrc.includes('data-a="assassinate">確認刺殺'), 'bottom bar confirms the assassination');
assert(appSrc.includes('data-a="mic"'), 'bottom bar toggles the mic');
assert(appSrc.includes("g.phase === 'end'"), 'bottom bar is hidden once the game ends');
assert(cssSrc.includes('.gamebar{position:fixed'), 'gamebar is fixed to the bottom safe area');
assert(cssSrc.includes('body:has(.gamebar) .myrole-fab'), 'identity fab is lifted above the gamebar');
assert(cssSrc.includes('body:has(.actpop-card.vote-panel) .gamebar'), 'gamebar hides while the vote/quest bottom sheet is open');

// 5. Team history: collapsed to one summary line by default, tap to expand.
assert(appSrc.includes('let teamHistOpen = false'), 'team history starts collapsed');
assert(appSrc.includes('function teamHistCardHtml'), 'team history card wrapper exists');
assert(appSrc.includes('function teamHistSummary'), 'collapsed summary line exists');
assert(appSrc.includes("case 'teamhist'"), 'tapping the bar toggles the drawer');
assert(appSrc.includes("teamHistOpen = false; queueModal"), 'history resets collapsed on a new game');
assert(cssSrc.includes('.thist-bar'), 'history bar CSS exists');
assert(cssSrc.includes('.thist-closed'), 'collapsed history card CSS exists');

// 6. Round table markers: expedition badge + assassin crosshair.
assert(appSrc.includes('出征隊員'), 'team members wear an 出征隊員 badge during vote/quest');
assert(appSrc.includes('assassin-lock'), 'assassin target gets a crosshair lock');
assert(cssSrc.includes('.assassin-lock'), 'crosshair CSS exists');
assert(cssSrc.includes('pointer-events:none'), 'crosshair never blocks seat taps');

// 7. Anti-peek card cannot be scrolled away or long-press selected.
assert(cssSrc.includes('.reveal .flip{touch-action:none'), 'role card disables touch scrolling while holding');

// 8. Versions bumped together.
assert(indexSrc.includes('app.js?v=144'), 'index.html loads app.js v141');
assert(indexSrc.includes('style.css?v=123'), 'index.html loads style.css v123');

// 9. Live server: boot, create an online (mic on) room, start a game, and
//    confirm the served app.js actually carries the Stage 3 UI.
function boot(port) {
  const data = '/tmp/av-online-ui-' + port + '-' + process.pid;
  fs.mkdirSync(data, { recursive: true });
  const srv = track(spawn(process.execPath, ['server.js'], { cwd: ROOT, detached: true, env: { ...process.env, PORT: String(port), DATA_DIR: data, DATABASE_URL: '', PURGE_TEST_DATA: '0', KEEPALIVE: '0', FORCE_LEADER_TEST: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }));
  let log = ''; srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
  return (async () => {
    const t0 = Date.now();
    while (!/on :/.test(log)) { if (Date.now() - t0 > 8000) throw new Error(log.slice(-400) || 'server'); await sleep(40); }
    return { url: 'http://127.0.0.1:' + port, srv };
  })();
}
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return; await sleep(30); }
  throw new Error('timeout waiting for condition');
}
(async () => {
  const port = 3450 + (process.pid % 200) + 50;
  const { url } = await boot(port);
  const served = await get(url + '/app.js?v=144');
  assert(served.includes('function phaseClockHtml'), 'served app.js carries the phase countdown strip');
  assert(served.includes('function gamebarHtml'), 'served app.js carries the bottom action bar');
  assert(served.includes("f.addEventListener('pointerdown'"), 'served app.js carries the press-and-hold identity card');
  assert(served.includes('出征隊員'), 'served app.js carries the expedition badge');
  assert(served.includes('assassin-lock'), 'served app.js carries the assassin crosshair');
  const servedUi = await get(url + '/companions-ui.js?v=25');
  assert(servedUi.includes("econ.gm ? '∞'"), 'served companions-ui.js carries the GM ∞ pills');
  assert(servedUi.includes("isGm || (econ.coins || 0) >= s.coins"), 'served companions-ui.js carries the GM free evolve coin check');
  assert(servedUi.includes("金幣 ${isGm ? 'GM 免費' : comma(s.coins)}"), 'served companions-ui.js shows GM 免費 for the evolve coin cost');

  // Online game starts in night with a server deadline for the countdown.
  const mk = async (name) => {
    const pid = 'ou' + name + Math.random().toString(36).slice(2, 8);
    const s = io(url, { transports: ['websocket'], forceNew: true });
    const c = { s, st: null };
    s.on('state', st => { c.st = st; });
    c.emit = (e, d) => new Promise(r => s.emit(e, d, r));
    c.act = (t, d) => c.emit('act', { type: t, data: d });
    await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('connect')), 8000); s.on('connect', () => { clearTimeout(t); res(); }); });
    await c.emit('hello', { pid, name });
    c.pid = pid;
    return c;
  };
  const host = await mk('Host');
  const r = await host.emit('create', { mic: true });
  assert(r.room, 'online room created (mic on)');
  assert((await host.act('capacity', { n: 5 })).ok, 'capacity 5');
  const others = [];
  for (let i = 2; i <= 5; i++) {
    const c = await mk('P' + i);
    others.push(c);
    await c.emit('join', { code: r.room });
    assert((await c.act('sit', { seat: i })).ok, 'sit ' + i);
  }
  await until(() => host.st && host.st.seated === 5, 8000);
  assert((await host.act('start')).ok, 'game started');
  await until(() => host.st && host.st.game && host.st.game.phase === 'night', 8000);
  assert(host.st.game.phaseEndsAt > Date.now(), 'night phase carries a server deadline for the countdown strip');
  assert(host.st.game.phaseEndsAt <= Date.now() + 16000, 'night deadline is ~15s out');

  console.log('online-ui tests passed');
  killAll();
  process.exit(0);
})().catch(e => { console.error(e); killAll(); process.exit(1); });
