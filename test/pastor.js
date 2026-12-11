// 10-player 牧師 board: fixed lineup, private quest-1 check, forced-evil 搗蛋鬼, choosing 騙子.
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');
const {
  PRESETS, PASTOR_PRESET, presetRoles, knowledge, inspectedSide, inspectionQueue,
  outcomeSide, currentSide, canPlayFail, assassinActor, ROLE_SIDE, boardOf,
} = require('../rules');

const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const root = path.join(__dirname, '..');

for (const n of [5, 6, 7, 8, 9, 10, 11, 12]) {
  const deal = presetRoles(n);
  assert(same(deal.good, PRESETS[n].good) && same(deal.evil, PRESETS[n].evil) && !deal.pastorFit && !deal.morganaAssassin, n + ' 標準版 preset is unchanged');
}
const tenPastor = presetRoles(10, { board: 'pastor', lancelot: true, advanced: true, oberon: false });
assert(tenPastor.overflow === false && tenPastor.morganaAssassin === true, '10 牧師 seats the fixed lineup and 莫甘娜 assassinates');
assert(same(tenPastor.good, PASTOR_PRESET.good) && same(tenPastor.evil, PASTOR_PRESET.evil), 'lineup is 梅林/牧師/派西維爾/搗蛋鬼/忠臣×2 and 莫德雷德/莫甘娜/騙子/奧伯倫');
assert(!tenPastor.good.includes('assassin') && !tenPastor.evil.includes('assassin'), 'there is no separate 刺客 card');
for (const n of [5, 6, 7, 8, 9, 11, 12]) {
  const bad = presetRoles(n, { board: 'pastor' });
  assert(bad.overflow === true && bad.pastorFit === 'count' && bad.good.length === 0 && bad.evil.length === 0, n + ' 牧師 is refused and does not borrow another lineup');
}
assert(boardOf({ board: 'pastor' }) === 'pastor' && boardOf({ board: 'nope' }) === 'standard', 'unknown boards stay 標準版');
assert(same(inspectionQueue(true, true), ['pastor', 'lady']), 'if both checks are due, pastor finishes before lady');
assert(same(inspectionQueue(true, false), ['pastor']) && same(inspectionQueue(false, true), ['lady']) && same(inspectionQueue(false, false), []), 'each check stays on its own step');
assert(inspectedSide('troublemaker', false) === 'evil' && inspectedSide('pastor', false) === 'good', '搗蛋鬼 displays evil and 牧師 displays good');
assert(inspectedSide('liar', false) === null && inspectedSide('liar', false, 'good') === 'good' && inspectedSide('liar', false, 'evil') === 'evil', '騙子 shows only a committed thumb');
assert(inspectedSide('unfaithful', false) === 'good' && inspectedSide('mordred', false) === 'evil', '不忠僕從 stays good and others stay true');
assert(outcomeSide('troublemaker') === 'good' && outcomeSide('liar') === 'evil' && outcomeSide('pastor') === 'good', '搗蛋鬼 wins with good and 騙子 wins with evil');
assert(currentSide('troublemaker') === 'good' && ROLE_SIDE.liar === 'evil' && canPlayFail('troublemaker', false) === false && canPlayFail('liar', false) === true, 'camps and fail rights follow the real side');
const pastorSeats = PASTOR_PRESET.good.concat(PASTOR_PRESET.evil).map((role, i) => ({ id: 's' + i, pid: 'p' + i, role }));
assert(assassinActor(pastorSeats).role === 'morgana', '莫甘娜 holds the knife when there is no assassin');

function sees(viewer) {
  const me = pastorSeats.find(s => s.role === viewer);
  return knowledge(pastorSeats, me, false).map(k => pastorSeats.find(s => s.id === k.id).role);
}
assert(sees('merlin').sort().join() === 'liar,morgana,oberon', '梅林 sees 騙子, 莫甘娜 and 奧伯倫');
assert(!sees('merlin').includes('troublemaker') && !sees('merlin').includes('mordred') && !sees('merlin').includes('pastor'), '梅林 does not see 搗蛋鬼, 莫德雷德 or 牧師 as evil');
assert(sees('pastor').length === 0 && sees('troublemaker').length === 0 && sees('oberon').length === 0, '牧師, 搗蛋鬼 and 奧伯倫 have no opening info');
assert(sees('liar').sort().join() === 'mordred,morgana' && sees('percival').sort().join() === 'merlin,morgana', '騙子 sees evil except 奧伯倫, and 派西維爾 is unchanged');

const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
assert(html.includes('app.js?v=143') && html.includes('style.css?v=123'), 'app cache is 116 and style cache is 109');
assert(app.includes('第二個任務開始前') && app.includes('不能再選擇'), 'rules say the liar chooses before quest 2 and then cannot');
assert(app.includes("boardBtn('pastor', '牧師'") && app.includes('牧師板子只供 10 人') && app.includes('data-pastor-table="1"'), 'picker, refusal and the rules table are in the client');
assert(app.includes('三人互坑邏輯') && app.includes('概率信息') && app.includes('確定信息'), 'rules intro keeps the probability table');
assert(app.includes('data-veil') && app.includes("data-a=\"pastorack\"") && app.includes("data-a=\"veil\""), '騙子 chooses in private and 牧師 acknowledges');
const rulesPage = app.slice(app.indexOf("case 'sorcerer'"), app.indexOf('let rulesSnapLock'));
assert(!rulesPage.includes('梅林看不到') && !rulesPage.includes('术士'), 'public rules after 術士 do not use the forbidden phrasing');
for (const role of ['pastor', 'troublemaker', 'liar']) {
  assert(fs.existsSync(path.join(root, 'public/img', role + '.webp')), role + ' card art exists');
  assert(fs.existsSync(path.join(root, 'public/img', role + '_t.webp')), role + ' thumb exists');
}

const DEAL = 'merlin,pastor,percival,troublemaker,servant,servant,mordred,morgana,liar,oberon';

function startServer(port, extra) {
  const data = '/tmp/av-pastor-' + port + '-' + process.pid;
  fs.rmSync(data, { recursive: true, force: true });
  fs.mkdirSync(data, { recursive: true });
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), DATA_DIR: data, DATABASE_URL: '', PURGE_TEST_DATA: '0', KEEPALIVE: '0', ...extra },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const ready = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('server ' + port)), 8000);
    srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
  });
  return { srv, ready, stop: () => { try { srv.kill('SIGKILL'); } catch (e) {} } };
}

function mk(url, i) {
  const s = io(url, { transports: ['websocket'], forceNew: true });
  const c = { s, st: null, i };
  c.emit = (e, d) => new Promise(r => s.emit(e, d, r));
  c.act = (t, d) => c.emit('act', { type: t, data: d });
  s.on('state', st => { c.st = st; });
  c.ready = new Promise(r => s.on('connect', async () => {
    await c.emit('hello', { pid: 'ps' + i + Math.random().toString(36).slice(2, 8), name: '騎士' + (i + 1), avatar: 'fox' });
    r();
  }));
  return c;
}
async function until(fn, ms = 10000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (fn()) return; await sleep(25); }
  throw new Error('timeout ' + (fn.name || ''));
}
async function seatAll(url, n) {
  const cs = Array.from({ length: n }, (_, i) => mk(url, i));
  await Promise.all(cs.map(c => c.ready));
  const made = await cs[0].emit('create');
  assert(made.room, 'room created');
  return { cs, code: made.room };
}
function who(cs, role) { return cs.find(c => c.st && c.st.game && c.st.game.me && c.st.game.me.role === role); }
function rolesOf(cs) { return cs.map(c => c.st.game.me.role); }
function sideLeak(cs) {
  return cs.map(c => ({
    role: c.st.game.me && c.st.game.me.role,
    check: c.st.game.me && c.st.game.me.pastorCheck,
    veil: c.st.game.me && c.st.game.me.veil,
    pending: c.st.game.me && c.st.game.me.ladyPending,
    lady: (c.st.game.ladyLog || []).map(l => ({ holder: l.holder, target: l.target, side: l.side })),
    top: c.st.game.pastor,
  }));
}

async function playRound(cs, members, failer) {
  await until(() => cs[0].st.game.phase === 'team');
  const g = cs[0].st.game;
  const leader = cs.find(c => c.st.meId === g.leaderId);
  const team = members.map(c => c.st.meId);
  assert(team.length === g.teamSizes[g.round], 'team size ' + g.teamSizes[g.round] + ' got ' + team.length);
  const prop = await leader.act('propose', { team });
  assert(prop.ok, 'propose ' + (prop && prop.error));
  await until(() => cs[0].st.game.phase === 'vote');
  for (const c of cs) assert((await c.act('vote', { approve: true })).ok, 'vote');
  await until(() => cs[0].st.game.phase === 'quest');
  for (const c of members) {
    const success = c !== failer;
    const r = await c.act('quest', { success, card: success ? 'success' : 'fail' });
    assert(r.ok, (c.st.game.me.role) + ' quest ' + (r && r.error));
  }
  await until(() => cs[0].st.game.phase !== 'quest');
}

(async () => {
  const stops = [];
  const portA = 36640 + (process.pid % 200);
  try {
    const A = startServer(portA, { FORCE_LEADER_TEST: '1', FORCE_LEADER: '3', FORCE_DEAL: DEAL });
    stops.push(A.stop);
    await A.ready;
    const url = 'http://127.0.0.1:' + portA;
    const { cs } = await seatAll(url, 10);
    assert((await cs[0].act('settings', { board: 'pastor' })).ok, 'select 牧師 on the default 8-seat room');
    await until(() => cs[0].st.settings.board === 'pastor' && cs[0].st.capacity === 8);
    assert(cs[0].st.capacity === 8 && cs[0].st.preset.pastorFit === 'count', 'selecting 牧師 does not change the player count or invent a lineup');
    const lance = await cs[0].act('settings', { lancelot: true });
    assert(lance && /牧師板子陣容已固定/.test(lance.error || ''), 'lancelot cannot rewrite the pastor lineup');
    const badBoard = await cs[0].act('settings', { board: 'seer' });
    assert(badBoard && /無效板子/.test(badBoard.error || ''), 'unknown board ids are still rejected');
    for (let i = 1; i < 8; i++) {
      await cs[i].emit('join', { code: cs[0].st.code });
      assert((await cs[i].act('sit', { seat: i + 1 })).ok, 'sit ' + (i + 1));
    }
    await until(() => cs[0].st.seated === 8);
    const early = await cs[0].act('start');
    assert(early && early.error === '牧師板子只供 10 人', '8 players cannot start 牧師 (' + (early && early.error) + ')');
    assert((await cs[0].act('capacity', { n: 9 })).ok, 'capacity can move to 9 without snapping');
    await until(() => cs[0].st.capacity === 9);
    await cs[8].emit('join', { code: cs[0].st.code });
    assert((await cs[8].act('sit', { seat: 9 })).ok, 'ninth seat');
    await until(() => cs[0].st.seated === 9);
    const nine = await cs[0].act('start');
    assert(nine && nine.error === '牧師板子只供 10 人', '9 players cannot start 牧師');
    assert((await cs[0].act('capacity', { n: 10 })).ok, 'capacity 10');
    await cs[9].emit('join', { code: cs[0].st.code });
    assert((await cs[9].act('sit', { seat: 10 })).ok, 'tenth seat');
    await until(() => cs[0].st.seated === 10 && cs[0].st.capacity === 10);
    assert((await cs[0].act('settings', { board: 'standard' })).ok, 'switch back to 標準版');
    await until(() => cs[0].st.settings.board === 'standard');
    assert(same(cs[0].st.preset.good, PRESETS[10].good) && same(cs[0].st.preset.evil, PRESETS[10].evil), '標準版 10 lineup is untouched');
    assert((await cs[0].act('settings', { board: 'pastor', lady: true, excalibur: false })).ok, '牧師 with 湖中仙女');
    await until(() => cs[0].st.settings.board === 'pastor' && cs[0].st.preset.morganaAssassin === true);
    assert(same(cs[0].st.preset.good, PASTOR_PRESET.good) && same(cs[0].st.preset.evil, PASTOR_PRESET.evil), '10-player lobby shows the pastor lineup');
    assert((await cs[0].act('start')).ok, '10-player 牧師 starts');
    await until(() => cs.every(c => c.st.game && c.st.game.me && c.st.game.me.role));
    const dealt = rolesOf(cs);
    assert(same(dealt, DEAL.split(',')), 'dealt exactly the forced pastor lineup ' + dealt.join(','));
    const pastor = who(cs, 'pastor');
    const trouble = who(cs, 'troublemaker');
    const liar = who(cs, 'liar');
    const merlin = who(cs, 'merlin');
    const morgana = who(cs, 'morgana');
    const percival = who(cs, 'percival');
    const mordred = who(cs, 'mordred');
    const oberon = who(cs, 'oberon');
    const servants = cs.filter(c => c.st.game.me.role === 'servant');
    assert(morgana.st.game.me.canAssassinate === true && cs.every(c => c.st.game.me.role !== 'assassin'), '莫甘娜 is the only assassin');
    assert(!cs.some(c => c.st.game.me.canAssassinate && c !== morgana), 'nobody else can assassinate');
    const merlinSeen = merlin.st.game.me.knows.map(k => cs.find(c => c.st.meId === k.id).st.game.me.role).sort();
    assert(same(merlinSeen, ['liar', 'morgana', 'oberon']), 'live 梅林 sees 騙子 and not 搗蛋鬼 ' + merlinSeen.join(','));
    assert(pastor.st.game.me.knows.length === 0 && trouble.st.game.me.knows.length === 0, '牧師 and 搗蛋鬼 open blind');
    assert(cs[0].st.game.phase === 'team' && cs[0].st.game.leaderId === trouble.st.meId, 'round 1 leader is the recorded troublemaker');
    assert(liar.st.game.me.veil && liar.st.game.me.veil.open && !liar.st.game.me.veil.side && !liar.st.game.me.veil.locked, '騙子 can choose from the start');
    assert(cs.filter(c => c !== liar).every(c => !c.st.game.me.veil) && cs.every(c => c.st.game.liarVeil == null), 'the choice is not on anyone else or the public game');

    await playRound(cs, [trouble, servants[0], servants[1]], null);
    // Wait for every client's own view of the pastor phase (and the
    // pastor's private result) before asserting on them: the server
    // broadcasts per socket, so cs[0] alone seeing the new phase does not
    // mean the other clients have it yet.
    await until(() => cs.every(c => c.st.game && c.st.game.phase === 'pastor') && pastor.st.game.me && pastor.st.game.me.pastorCheck);
    assert(cs.every(c => c.st.game.phase === 'pastor'), 'after quest 1 the phase is pastor, not lady');
    assert(cs.every(c => (c.st.game.ladyLog || []).length === 0), 'lady has not run');
    assert(pastor.st.game.me.pastorCheck && pastor.st.game.me.pastorCheck.side === 'evil' && pastor.st.game.me.pastorCheck.self === false, '牧師 sees 👎 for 搗蛋鬼');
    assert(pastor.st.game.me.pastorCheck.targetId === trouble.st.meId, 'the check is the first leader');
    assert(cs.filter(c => c !== pastor).every(c => !c.st.game.me.pastorCheck), 'only 牧師 receives the result');
    assert(sideLeak(cs).every(row => row.top == null), 'the result is not a public game field');
    const earlyAck = await trouble.act('pastorack');
    assert(earlyAck && earlyAck.error, '搗蛋鬼 cannot close the pastor check');

    assert(liar.st.game.me.veil.open && cs[0].st.game.round === 0, 'the pastor step is still before quest 2, so the choice stays open');
    assert((await pastor.act('pastorack')).ok, '牧師 continues');
    await until(() => cs[0].st.game.phase === 'team' && cs[0].st.game.round === 1);
    // The veil locks server-side in the same step, but the liar's socket
    // may not have received that broadcast yet: wait on the liar's own
    // view before asserting on it.
    await until(() => liar.st.game.me.veil && liar.st.game.me.veil.locked && liar.st.game.me.veil.side === 'evil');
    assert(cs[0].st.game.phase !== 'lady', 'quest 1 does not also open lady');
    assert(liar.st.game.me.veil.locked && liar.st.game.me.veil.side === 'evil' && !liar.st.game.me.veil.open, 'a missed choice locks to evil when quest 2 starts');
    assert((await liar.act('veil', { side: 'good' })).error, 'the choice cannot change after quest 2 starts');
    assert(cs.filter(c => c !== liar).every(c => !c.st.game.me.veil), 'other players are not told the choice was missed');

    await playRound(cs, [servants[0], servants[1], pastor, liar], liar);
    await until(() => cs[0].st.game.phase === 'lady');
    assert(cs[0].st.game.ladyId === percival.st.meId, 'lady holder is still the opening holder');
    assert((await percival.act('lady', { id: trouble.st.meId })).ok, 'lady checks 搗蛋鬼');
    await until(() => percival.st.game.ladyLog.some(l => l.target === trouble.st.meId && l.side === 'evil'));
    assert(percival.st.game.ladyLog.some(l => l.target === trouble.st.meId && l.side === 'evil'), 'lady shows 搗蛋鬼 as evil');
    assert(cs.filter(c => c !== percival).every(c => (c.st.game.ladyLog || []).every(l => l.side == null)), 'lady side stays with the holder');
    assert(!pastor.st.game.me.pastorCheck || pastor.st.game.me.pastorCheck.side === 'evil', 'the pastor result is unchanged by lady');
    await until(() => cs[0].st.game.phase === 'team');

    await playRound(cs, [merlin, pastor, percival, servants[0]], null);
    await until(() => cs[0].st.game.phase === 'lady' && cs[0].st.game.ladyId === trouble.st.meId);
    assert((await trouble.act('lady', { id: liar.st.meId })).ok, 'lady selects 騙子');
    await until(() => trouble.st.game.ladyLog.some(l => l.target === liar.st.meId && l.side === 'evil'));
    assert(!liar.st.game.me.veil.open && !trouble.st.game.me.ladyPending, 'lady does not ask 騙子 to choose again');
    const lieRow = trouble.st.game.ladyLog.find(l => l.target === liar.st.meId);
    assert(lieRow && lieRow.side === 'evil' && lieRow.lied == null && lieRow.choice == null, 'lady uses the locked evil thumb only');
    assert(pastor.st.game.me.pastorCheck.side === 'evil' && !pastor.st.game.ladyLog.some(l => l.side), 'pastor result did not leak into the lady log');
    await until(() => cs[0].st.game.phase === 'team');

    await playRound(cs, [merlin, pastor, percival, servants[0], servants[1]], null);
    await until(() => cs[0].st.game.phase === 'assassin');
    assert(cs[0].st.game.phase !== 'lady' && cs[0].st.game.phase !== 'pastor', 'the third good quest opens assassination, not another check');
    const stab = await morgana.act('assassinate', { id: merlin.st.meId });
    assert(stab.ok, '莫甘娜 assassinates ' + (stab && stab.error));
    await until(() => cs[0].st.game.phase === 'end');
    assert(cs[0].st.game.winner === 'evil' && /莫甘娜/.test(cs[0].st.game.reason || ''), '莫甘娜 stab wins for evil (' + cs[0].st.game.reason + ')');
    const endTrouble = cs[0].st.game.seats.find(s => s.role === 'troublemaker');
    const endLiar = cs[0].st.game.seats.find(s => s.role === 'liar');
    assert(endTrouble.winsWith === 'good' && endTrouble.side === 'good' && endLiar.winsWith === 'evil' && endLiar.side === 'evil', 'stakes follow the real camps');
    cs.forEach(c => c.s.close());

    async function precommit(side) {
      const port = portA + 20 + (side === 'good' ? 1 : 2);
      const S = startServer(port, { FORCE_LEADER_TEST: '1', FORCE_LEADER: '8', FORCE_DEAL: DEAL });
      stops.push(S.stop);
      await S.ready;
      const u = 'http://127.0.0.1:' + port;
      const room = await seatAll(u, 10);
      const group = room.cs;
      assert((await group[0].act('capacity', { n: 10 })).ok, side + ' capacity');
      for (let i = 1; i < 10; i++) {
        await group[i].emit('join', { code: room.code });
        assert((await group[i].act('sit', { seat: i + 1 })).ok, side + ' sit');
      }
      await until(() => group[0].st.seated === 10);
      assert((await group[0].act('settings', { board: 'pastor', lady: true })).ok, side + ' board');
      assert((await group[0].act('start')).ok, side + ' start');
      await until(() => group.every(c => c.st.game && c.st.game.me.role));
      const p = who(group, 'pastor');
      const l = who(group, 'liar');
      const other = side === 'good' ? 'evil' : 'good';
      assert((await l.act('veil', { side: other })).ok, side + ' first pick');
      await until(() => l.st.game.me.veil && l.st.game.me.veil.side === other && l.st.game.me.veil.open);
      assert((await l.act('veil', { side })).ok, side + ' changes the pick before quest 2');
      await until(() => l.st.game.me.veil && l.st.game.me.veil.side === side && l.st.game.me.veil.open);
      assert(l.st.game.me.veil.open && l.st.game.me.veil.side === side, side + ' choice is stored and still editable');
      assert(group.filter(c => c !== l).every(c => !c.st.game.me.veil), side + ' choice stays off other screens');
      const leaderC = group.find(c => c.st.meId === group[0].st.game.leaderId);
      const team = [leaderC, who(group, 'merlin'), who(group, 'percival')].filter((c, i, arr) => arr.indexOf(c) === i);
      while (team.length < 3) team.push(group.find(c => !team.includes(c) && c.st.game.me.role === 'servant'));
      await playRound(group, team.slice(0, 3), null);
      await until(() => group[0].st.game.phase === 'pastor' && p.st.game.me && p.st.game.me.pastorCheck);
      assert(p.st.game.me.pastorCheck.pending === false && p.st.game.me.pastorCheck.side === side && !p.st.game.me.pastorCheck.lied, side + ' pastor uses the committed thumb immediately');
      assert(group.filter(c => c !== p).every(c => !c.st.game.me.pastorCheck), side + ' pastor result stays private');
      assert((await p.act('pastorack')).ok, side + ' pastor continues');
      await until(() => group[0].st.game.round === 1 && l.st.game.me.veil.locked);
      assert((await l.act('veil', { side: other })).error, side + ' cannot choose after quest 2 starts');
      const holder = group.find(c => c.st.meId === group[0].st.game.ladyId);
      await playRound(group, group.filter(c => c.st.game.me.role !== 'liar').slice(0, group[0].st.game.teamSizes[group[0].st.game.round]), null);
      await until(() => group[0].st.game.phase === 'lady');
      assert((await holder.act('lady', { id: l.st.meId })).ok, side + ' lady checks the liar');
      await until(() => holder.st.game.ladyLog.some(row => row.target === l.st.meId && row.side === side));
      assert(!l.st.game.me.veil.open && !holder.st.game.me.ladyPending, side + ' lady does not open a new choice');
      group.forEach(c => c.s.close());
    }
    await precommit('good');
    await precommit('evil');

    {
      const port = portA + 24;
      const S = startServer(port, { FORCE_LEADER_TEST: '1', FORCE_LEADER: '8', FORCE_DEAL: DEAL });
      stops.push(S.stop);
      await S.ready;
      const u = 'http://127.0.0.1:' + port;
      const room = await seatAll(u, 10);
      const group = room.cs;
      assert((await group[0].act('capacity', { n: 10 })).ok, 'during capacity');
      for (let i = 1; i < 10; i++) {
        await group[i].emit('join', { code: room.code });
        assert((await group[i].act('sit', { seat: i + 1 })).ok, 'during sit');
      }
      await until(() => group[0].st.seated === 10);
      assert((await group[0].act('settings', { board: 'pastor', lady: false })).ok, 'during board');
      assert((await group[0].act('start')).ok, 'during start');
      await until(() => group.every(c => c.st.game && c.st.game.me.role));
      const p = who(group, 'pastor');
      const l = who(group, 'liar');
      const leaderC = group.find(c => c.st.meId === group[0].st.game.leaderId);
      await playRound(group, [leaderC, who(group, 'merlin'), who(group, 'percival')], null);
      await until(() => group[0].st.game.phase === 'pastor' && group[0].st.game.round === 0 && p.st.game.me && p.st.game.me.pastorCheck && l.st.game.me && l.st.game.me.veil && l.st.game.me.veil.locked);
      assert(p.st.game.me.pastorCheck.pending === false && p.st.game.me.pastorCheck.side === 'evil', 'pastor defaults an uncommitted liar to evil, like lady');
      assert(l.st.game.me.veil.locked && l.st.game.me.veil.side === 'evil' && !l.st.game.me.veil.open, 'the missed choice locks to evil when pastor opens');
      assert(group.filter(c => c !== l).every(c => !c.st.game.me.veil) && group.every(c => c.st.game.liarVeil == null), 'the default stays off other screens and the public game');
      assert((await l.act('veil', { side: 'good' })).error, 'liar cannot change after pastor defaults the veil');
      assert((await p.act('pastorack')).ok, 'pastor can continue after the default');
      await until(() => group[0].st.game.phase === 'team' && group[0].st.game.round === 1);
      assert(group.filter(c => c !== p).every(c => !c.st.game.me.pastorCheck), 'pastor result stays private after the default');
      group.forEach(c => c.s.close());
    }

    const portB = portA + 30;
    const B = startServer(portB, { FORCE_LEADER_TEST: '1', FORCE_LEADER: '1', FORCE_DEAL: DEAL });
    stops.push(B.stop);
    await B.ready;
    const ub = 'http://127.0.0.1:' + portB;
    const roomB = await seatAll(ub, 10);
    const gb = roomB.cs;
    assert((await gb[0].act('capacity', { n: 10 })).ok, 'self capacity');
    for (let i = 1; i < 10; i++) {
      await gb[i].emit('join', { code: roomB.code });
      assert((await gb[i].act('sit', { seat: i + 1 })).ok, 'self sit');
    }
    await until(() => gb[0].st.seated === 10);
    assert((await gb[0].act('settings', { board: 'pastor', lady: true })).ok, 'self board');
    assert((await gb[0].act('start')).ok, 'self start');
    await until(() => gb[0].st.game && gb[0].st.game.phase === 'team');
    const gid1 = gb[0].st.game.gid;
    const firstLeader = gb[0].st.game.leaderId;
    const pastorB = () => who(gb, 'pastor');
    assert(firstLeader === pastorB().st.meId, 'pastor is the opening leader');
    await until(() => gb[0].st.game.phase === 'team');
    {
      const g0 = gb[0].st.game;
      const leader = gb.find(c => c.st.meId === g0.leaderId);
      const team = gb.slice(0, g0.teamSizes[g0.round]).map(c => c.st.meId);
      assert((await leader.act('propose', { team })).ok, 'reject proposal');
      await until(() => gb[0].st.game.phase === 'vote');
      for (const c of gb) assert((await c.act('vote', { approve: false })).ok, 'reject vote');
      await until(() => gb[0].st.game.phase === 'team' && gb[0].st.game.leaderId !== firstLeader);
    }
    const rotated = gb[0].st.game.leaderId;
    await playRound(gb, [who(gb, 'merlin'), who(gb, 'percival'), who(gb, 'servant') || gb.find(c => c.st.game.me.role === 'servant')], null);
    await until(() => gb[0].st.game.phase === 'pastor' && pastorB().st.game.me && pastorB().st.game.me.pastorCheck);
    const check = pastorB().st.game.me.pastorCheck;
    assert(check.self === true && check.side === 'good' && check.targetId === firstLeader && check.targetId !== rotated, 'self-check uses the recorded round-1 leader, not the rotated leader');
    assert(gb.filter(c => c !== pastorB()).every(c => !c.st.game.me.pastorCheck), 'self-check stays private');
    assert((await pastorB().act('pastorack')).ok, 'self ack');
    await until(() => gb[0].st.game.phase === 'team');
    assert((await gb[0].act('endearly')).ok, 'end the self-check game');
    await until(() => gb[0].st.game.phase === 'end');
    assert((await gb[0].act('lobby')).ok, 'return to the lobby');
    await until(() => !gb[0].st.game);
    assert((await gb[0].act('start')).ok, 'rematch starts');
    await until(() => gb[0].st.game && gb[0].st.game.gid && gb[0].st.game.gid !== gid1 && gb[0].st.game.phase === 'team');
    const gid2 = gb[0].st.game.gid;
    const first2 = gb[0].st.game.leaderId;
    {
      const g0 = gb[0].st.game;
      const leader = gb.find(c => c.st.meId === g0.leaderId);
      const team = gb.slice(0, g0.teamSizes[g0.round]).map(c => c.st.meId);
      assert((await leader.act('propose', { team })).ok, 'rematch reject proposal');
      await until(() => gb[0].st.game.phase === 'vote');
      for (const c of gb) await c.act('vote', { approve: false });
      await until(() => gb[0].st.game.phase === 'team' && gb[0].st.game.leaderId !== first2);
    }
    await playRound(gb, gb.slice(0, 3), null);
    await until(() => gb[0].st.game.phase === 'pastor' && pastorB().st.game.me && pastorB().st.game.me.pastorCheck);
    const again = pastorB().st.game.me.pastorCheck;
    assert(gb[0].st.game.gid === gid2 && again.targetId === first2 && again.self === true && again.side === 'good', 'rematch records the new round-1 leader');
    gb.forEach(c => c.s.close());

    console.log('PASTOR LOGIC PASSED');
    if (process.env.SKIP_STILLS === '1') return;
    await shootStills(portA + 40);
    console.log('PASTOR STILLS PASSED');
  } finally {
    stops.forEach(fn => fn());
  }
})().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });

async function shootStills(portBase) {
  const ART = (process.env.OUT || '/workspace/avalon-artifacts');
  fs.mkdirSync(ART, { recursive: true });
  const CDP_PORT = portBase + 80;
  const chrome = spawn('google-chrome', [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--remote-debugging-port=' + CDP_PORT, '--user-data-dir=/tmp/chrome-pastor-' + process.pid, 'about:blank',
  ], { stdio: 'ignore' });
  const stopChrome = () => { try { chrome.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', stopChrome);
  try {
    let page;
    for (let i = 0; i < 40 && !page; i++) {
      try { page = JSON.parse(await get('http://127.0.0.1:' + CDP_PORT + '/json/list')).find(t => t.type === 'page'); } catch (e) { await sleep(150); }
    }
    if (!page) throw new Error('no chrome');
    const cdp = new CDP(page.webSocketDebuggerUrl);
    await cdp.ready();
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
    const rulesUrl = 'http://127.0.0.1:' + (portBase) + '/';
    // Rules page can be served by a tiny static-capable game server.
    const rulesSrv = startServer(portBase, {});
    await rulesSrv.ready;
    await cdp.send('Page.navigate', { url: rulesUrl });
    const home = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('[data-a="go"][data-v="rules"]')) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
    assert(home === 1, 'home ready for rules');
    await cdp.eval(`document.querySelector('[data-a="go"][data-v="rules"]').click()`);
    await sleep(200);
    await cdp.eval(`document.querySelector('.rules-shell .tabs button[data-v="pastor"]').click()`);
    await sleep(200);
    await cdp.eval(`document.querySelector('[data-pastor-table]').scrollIntoView({ block: 'center' })`);
    await sleep(150);
    const tableText = await cdp.eval(`document.querySelector('[data-pastor-table]').innerText`);
    assert(tableText.includes('👎') && tableText.includes('👍') && tableText.includes('搗蛋鬼') && tableText.includes('騙子'), 'rules table text ' + tableText);
    const rulesText = await cdp.eval(`(document.querySelector('.rules-page[data-tab="pastor"]') || document.body).innerText`);
    assert(rulesText.includes('第二個任務開始前') && rulesText.includes('不能再'), 'rules page says the choice closes before quest 2');
    await cdp.shot(path.join(ART, 'pastor-rules-375.png'));
    rulesSrv.stop();

    await shootLiar(cdp, portBase + 1);
  } finally {
    stopChrome();
  }
}

async function shootLiar(cdp, port) {
  const ART = (process.env.OUT || '/workspace/avalon-artifacts');
  const deal = 'liar,pastor,percival,troublemaker,servant,servant,mordred,morgana,merlin,oberon';
  const srv = startServer(port, { FORCE_LEADER_TEST: '1', FORCE_LEADER: '3', FORCE_DEAL: deal });
  await srv.ready;
  const url = 'http://127.0.0.1:' + port;
  try {
    const guests = [];
    for (let i = 0; i < 10; i++) {
      const guestKey = 'liarstill' + port + 'x' + i;
      const name = i === 0 ? '騙' : ('騎士' + (i + 1));
      const j = await fetch(url + '/api/auth/guest', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ guestKey, profile: { name, avatar: 'fox' } }),
      }).then(r => r.json());
      guests.push({ ...j, guestKey, name });
    }
    const bots = guests.map((g, i) => bot(url, g, i));
    await Promise.all(bots.map(b => b.ready));
    const made = await bots[0].emit('create', {});
    assert((await bots[0].act('capacity', { n: 10 })).ok, 'liar stills capacity');
    assert((await bots[0].act('settings', { board: 'pastor', lady: true })).ok, 'liar stills board');
    for (let i = 1; i < 10; i++) {
      await bots[i].emit('join', { code: made.room });
      assert((await bots[i].act('sit', { seat: i + 1 })).ok, 'liar stills sit');
    }
    await until(() => bots[0].st && bots[0].st.seated === 10);
    assert((await bots[0].act('start')).ok, 'liar stills start');
    await until(() => bots[0].st.game && bots[0].st.game.phase === 'team');
    await showLobby(cdp, url, guests[0], true);
    const open = await cdp.eval(`new Promise(r => { let quiet = 0, n = 0; const t = setInterval(() => {
      const flip = document.querySelector('#flip'); if (flip && !flip.classList.contains('on')) flip.click();
      const modal = document.querySelector('#modal');
      const hidden = !!(modal && modal.classList.contains('hidden'));
      const btn = document.querySelector('#sheet #ok');
      const card = document.querySelector('[data-veil="open"]');
      if (!hidden && btn) { btn.click(); quiet = 0; }
      else if (hidden && card && card.innerText.includes('👍 好人') && card.innerText.includes('👎 壞人')) quiet += 1;
      else quiet = 0;
      if (quiet >= 3) { clearInterval(t); r({ ok: 1, text: card.innerText }); }
      if (++n > 50) { clearInterval(t); r({ ok: 0, text: (document.body.innerText || '').slice(0, 180) }); }
    }, 150); })`);
    assert(open && open.ok === 1, 'liar choice is on screen ' + JSON.stringify(open));
    await cdp.eval(`document.querySelector('[data-veil="open"]').scrollIntoView({ block: 'center' })`);
    await cdp.shot(path.join(ART, 'liar-choice-open-375.png'));
    await cdp.eval(`document.querySelector('[data-veil="open"] [data-side="good"]').click()`);
    await until(() => bots[0].st.game.me.veil && bots[0].st.game.me.veil.side === 'good');
    const cs = bots;
    const leader = cs.find(c => c.st.meId === cs[0].st.game.leaderId);
    const pool = cs.filter(c => c !== leader);
    await playRound(cs, [leader, pool[0], pool[1]], null);
    await until(() => cs[0].st.game.phase === 'pastor');
    const pastor = cs.find(c => c.st.game.me.role === 'pastor');
    assert((await pastor.act('pastorack')).ok, 'stills pastor ack');
    await until(() => cs[0].st.game.round === 1 && cs[0].st.game.me.veil && cs[0].st.game.me.veil.locked);
    const locked = await cdp.eval(`new Promise(r => { let quiet = 0, n = 0; const t = setInterval(() => {
      const flip = document.querySelector('#flip'); if (flip && !flip.classList.contains('on')) flip.click();
      const modal = document.querySelector('#modal');
      const hidden = !!(modal && modal.classList.contains('hidden'));
      const btn = document.querySelector('#sheet #ok');
      const card = document.querySelector('[data-veil="locked"]');
      if (!hidden && btn) { btn.click(); quiet = 0; }
      else if (hidden && card) quiet += 1;
      else quiet = 0;
      if (quiet >= 3) { clearInterval(t); r({ ok: 1, text: card.innerText, buttons: card.querySelectorAll('[data-a="veil"]').length }); }
      if (++n > 50) { clearInterval(t); r({ ok: 0, text: (document.body.innerText || '').slice(0, 200) }); }
    }, 150); })`);
    assert(locked && locked.ok === 1 && locked.buttons === 0 && locked.text.includes('👍') && locked.text.includes('好人'), 'locked choice has no buttons ' + JSON.stringify(locked));
    await cdp.eval(`document.querySelector('[data-veil="locked"]').scrollIntoView({ block: 'center' })`);
    await cdp.shot(path.join(ART, 'liar-choice-locked-375.png'));
    await showLobby(cdp, url, guests[2], true);
    const hidden = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (document.querySelector('.card') && !document.querySelector('[data-veil]')) { clearInterval(t); r(1); } }, 80); setTimeout(() => r(0), 8000); })`);
    assert(hidden === 1, 'a non-liar does not see the choice');
    await cdp.shot(path.join(ART, 'liar-choice-hidden-375.png'));
    const round = cs[0].st.game;
    const qLeader = cs.find(c => c.st.meId === round.leaderId);
    const mates = cs.filter(c => c !== qLeader).slice(0, round.teamSizes[round.round] - 1);
    await playRound(cs, [qLeader, ...mates], null);
    await until(() => cs[0].st.game.phase === 'lady');
    const holder = cs.find(c => c.st.meId === cs[0].st.game.ladyId);
    const liar = cs.find(c => c.st.game.me.role === 'liar');
    assert(holder.st.game.me.role === 'percival', 'percival holds lady for the still');
    assert((await holder.act('lady', { id: liar.st.meId })).ok, 'lady uses the locked thumb');
    await until(() => holder.st.game.ladyLog.some(row => row.target === liar.st.meId && row.side === 'good'));
    assert(!liar.st.game.me.veil.open, 'liar is not offered a new choice');
    const seen = await cdp.eval(`new Promise(r => { let n = 0; const t = setInterval(() => {
      const face = document.querySelector('.lady-reveal');
      if (face && face.innerText.includes('好人')) { clearInterval(t); r({ ok: 1, text: face.innerText }); return; }
      const btn = document.querySelector('#sheet #ok'); if (btn) btn.click();
      if (++n > 40) { clearInterval(t); r({ ok: 0, text: (document.body.innerText || '').slice(0, 180) }); }
    }, 200); })`);
    assert(seen && seen.ok === 1, 'lady screen shows the locked good thumb ' + JSON.stringify(seen));
    await cdp.eval(`(() => { const f = document.querySelector('#flip'); if (f && !f.classList.contains('on')) f.click(); })()`);
    await sleep(350);
    const flipped = await cdp.eval(`(() => { const face = document.querySelector('.lady-reveal'); const r = face ? face.getBoundingClientRect() : null; return { text: face ? face.innerText : '', on: !!(document.querySelector('#flip') && document.querySelector('#flip').classList.contains('on')), h: r ? r.height : 0 }; })()`);
    assert(flipped.on && flipped.text.includes('好人') && flipped.h > 40, 'lady card is flipped open ' + JSON.stringify(flipped));
    await cdp.shot(path.join(ART, 'liar-lady-locked-375.png'));
    bots.forEach(c => { try { c.s.close(); } catch (e) {} });
  } finally {
    srv.stop();
  }
}

async function shootThumb(cdp, port, leader, side, file) {
  const ART = (process.env.OUT || '/workspace/avalon-artifacts');
  const stillDeal = 'pastor,merlin,percival,troublemaker,servant,servant,mordred,morgana,liar,oberon';
  const srv = startServer(port, { FORCE_LEADER_TEST: '1', FORCE_LEADER: leader, FORCE_DEAL: stillDeal });
  await srv.ready;
  const url = 'http://127.0.0.1:' + port;
  try {
    const guests = [];
    for (let i = 0; i < 10; i++) {
      const guestKey = 'pst' + port + 'x' + i;
      const j = await fetch(url + '/api/auth/guest', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ guestKey, profile: { name: i === 0 ? '牧' : ('騎士' + (i + 1)), avatar: 'fox' } }),
      }).then(r => r.json());
      guests.push({ ...j, guestKey });
    }
    const bots = guests.map((g, i) => bot(url, g, i));
    await Promise.all(bots.map(b => b.ready));
    const made = await bots[0].emit('create', {});
    assert((await bots[0].act('capacity', { n: 10 })).ok, 'stills capacity');
    assert((await bots[0].act('settings', { board: 'pastor', lady: false })).ok, 'stills board');
    for (let i = 1; i < 10; i++) {
      await bots[i].emit('join', { code: made.room });
      assert((await bots[i].act('sit', { seat: i + 1 })).ok, 'stills sit ' + (i + 1));
    }
    await until(() => bots[0].st && bots[0].st.seated === 10 && bots[0].st.preset && bots[0].st.preset.good && bots[0].st.preset.good.includes('pastor'));
    if (side === 'evil') {
      await showLobby(cdp, url, guests[0]);
      const lineup = await cdp.eval(`(() => { const el = document.querySelector('.preset'); if (el) el.scrollIntoView({ block: 'center' }); return (document.querySelector('.preset') || {}).innerText || ''; })()`);
      assert(/牧師/.test(lineup) && /搗蛋鬼/.test(lineup) && /騙子/.test(lineup) && /莫甘娜負責刺殺/.test(lineup), 'lobby lineup ' + lineup.replace(/\s+/g, ' '));
      await cdp.shot(path.join(ART, 'pastor-lineup-375.png'));
      await cdp.eval(`document.querySelector('[data-a="cfg"]').click()`);
      await sleep(250);
      const picked = await cdp.eval(`(() => { const b = document.querySelector('.boardpick[data-b="pastor"]'); return { sel: !!(b && b.classList.contains('sel')), text: b ? b.innerText : '' }; })()`);
      assert(picked.sel && /牧師/.test(picked.text), 'board picker shows 牧師 ' + JSON.stringify(picked));
      await cdp.shot(path.join(ART, 'pastor-board-375.png'));
      await cdp.eval(`document.querySelector('[data-a="cfgclose"]').click()`);
      await sleep(150);
    } else {
      await showLobby(cdp, url, guests[0]);
    }
    assert((await bots[0].act('start')).ok, 'stills start ' + side);
    await until(() => bots[0].st.game && bots[0].st.game.phase === 'team');
    const cs = bots;
    const leaderC = cs.find(c => c.st.meId === cs[0].st.game.leaderId);
    const pool = cs.filter(c => c !== leaderC && c.st.game.me.role !== 'pastor');
    await playRound(cs, [leaderC, pool[0], pool[1]], null);
    await until(() => cs[0].st.game.phase === 'pastor');
    const opened = await cdp.eval(`new Promise(r => {
      let quiet = 0, n = 0;
      const t = setInterval(() => {
        const flip = document.querySelector('#flip'); if (flip && !flip.classList.contains('on')) flip.click();
        const modal = document.querySelector('#modal');
        const hidden = !!(modal && modal.classList.contains('hidden'));
        const btn = document.querySelector('#sheet #ok');
        if (!hidden && btn) { btn.click(); quiet = 0; }
        else if (hidden && document.querySelector('[data-pastor="result"]')) quiet += 1;
        else quiet = 0;
        if (quiet >= 4) { clearInterval(t); r({ ok: 1 }); }
        if (++n > 70) { clearInterval(t); r({ ok: 0, text: (document.body.innerText || '').slice(0, 180) }); }
      }, 150);
    })`);
    assert(opened && opened.ok === 1, file + ' pastor result opened ' + JSON.stringify(opened));
    await cdp.eval(`const el = document.querySelector('[data-pastor="result"]'); if (el) el.scrollIntoView({ block: 'center' });`);
    await sleep(200);
    const shown = await cdp.eval(`(() => { const el = document.querySelector('[data-pastor="result"]'); return el ? { side: el.dataset.side, text: el.innerText } : null; })()`);
    assert(shown && shown.side === side && shown.text.includes(side === 'good' ? '👍' : '👎'), file + ' private result ' + JSON.stringify(shown));
    const leaked = await cdp.eval(`document.body.innerText.includes('這是撒謊') || document.body.innerText.includes('主動撒謊')`);
    assert(leaked === false, 'the live result does not say the thumb was a lie');
    await cdp.shot(path.join(ART, file));
    bots.forEach(c => { try { c.s.close(); } catch (e) {} });
  } finally {
    srv.stop();
  }
}

async function showLobby(cdp, appUrl, person, inGame) {
  const profile = JSON.stringify({ name: person.name || '牧', avatar: 'fox', bg: '#ffffff', fx: 'spot', pendant: 'none' });
  const marker = '?pst=' + person.user.id;
  await cdp.send('Page.navigate', { url: appUrl + '/' });
  const landed = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (location.origin === ${JSON.stringify(appUrl)} && document.body) { clearInterval(t); r(1); } }, 40); setTimeout(() => r(0), 8000); })`);
  assert(landed === 1, 'stills origin ready');
  await cdp.eval(`localStorage.setItem('cc.token', ${JSON.stringify(person.token)}); localStorage.setItem('cc.pid', ${JSON.stringify(person.user.id)}); localStorage.setItem('cc.guest', ${JSON.stringify(person.guestKey)}); localStorage.setItem('cc.profile', ${JSON.stringify(profile)}); location.replace(${JSON.stringify(appUrl + '/' + marker)})`);
  const readyCheck = inGame
    ? `document.querySelector('.st')`
    : `document.querySelector('.preset') && document.querySelector('[data-a="cfg"]')`;
  const ready = await cdp.eval(`new Promise(r => { const t = setInterval(() => { if (location.href.includes(${JSON.stringify(marker)}) && ${readyCheck}) { clearInterval(t); r(1); } }, 80); setTimeout(() => r(0), 8000); })`);
  assert(ready === 1, inGame ? 'game visible for stills' : 'lobby visible for stills');
  await sleep(200);
}

function bot(url, guest, i) {
  const s = io(url, { transports: ['websocket'], forceNew: true });
  const c = { s, st: null, i };
  c.emit = (e, d) => new Promise(r => s.emit(e, d, r));
  c.act = (t, d) => c.emit('act', { type: t, data: d });
  s.on('state', st => { c.st = st; });
  c.ready = new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('bot ' + i)), 8000);
    s.on('connect', async () => {
      clearTimeout(t);
      const h = await c.emit('hello', { guestKey: guest.guestKey, token: guest.token, name: i === 0 ? '牧' : ('騎士' + (i + 1)) });
      if (!h || h.error) rej(new Error((h && h.error) || 'hello'));
      else res();
    });
  });
  return c;
}

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve(d)); }).on('error', reject);
  });
}
class CDP {
  constructor(wsUrl) { this.ws = new WebSocket(wsUrl); this.id = 0; this.pending = new Map();
    this.ws.addEventListener('message', ev => { const msg = JSON.parse(ev.data); if (msg.id && this.pending.has(msg.id)) { const p = this.pending.get(msg.id); this.pending.delete(msg.id); msg.error ? p.reject(new Error(JSON.stringify(msg.error))) : p.resolve(msg.result); } });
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
  async shot(file) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
  }
}
