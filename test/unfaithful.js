// 不忠僕從版: 9 and 10 player lineups, visibility, optional assassination, evil-aligned win.
const { spawn } = require('child_process');
const path = require('path');
const { io } = require('socket.io-client');
const { presetRoles, ROLE_SIDE, outcomeSide, currentSide, canPlayFail, knowledge, EVIL_COUNT } = require('../rules');

const PORT = 36110 + (process.pid % 700);
const URL = 'http://127.0.0.1:' + PORT;
const DATA = '/tmp/av-unfaithful-' + process.pid;
const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const nine = presetRoles(9, { board: 'unfaithful' });
assert(nine.overflow === false && nine.good.join() === 'merlin,percival,servant,servant,servant,unfaithful', '9 good lineup');
assert(nine.evil.join() === 'mordred,morgana,assassin' && !nine.evil.includes('oberon'), '9 evil lineup has no Oberon');
const ten = presetRoles(10, { board: 'unfaithful' });
assert(ten.good.join() === nine.good.join() && ten.evil.join() === 'mordred,morgana,assassin,oberon', '10 adds Oberon only');
for (const n of [5, 6, 7, 8, 11, 12]) {
  const bad = presetRoles(n, { board: 'unfaithful', lancelot: true, advanced: true, oberon: false });
  assert(bad.overflow === true, n + ' is not a 不忠僕從版 table');
}
const std = presetRoles(10);
assert(std.good.filter(r => r === 'servant').length === 4 && !std.good.includes('unfaithful'), 'standard 10 is unchanged');
assert(outcomeSide('unfaithful') === 'evil' && currentSide('unfaithful') === 'good' && ROLE_SIDE.unfaithful === 'good', 'camp is good, wins with evil');
assert(canPlayFail('unfaithful', false) === false, 'cannot play fail');

function seatsOf(roles) {
  return roles.map((role, i) => ({ pid: 'p' + i, id: 's' + i, role }));
}
function sees(roles, viewer, label) {
  const seats = seatsOf(roles);
  const me = seats[roles.indexOf(viewer)];
  return knowledge(seats, me, false).filter(k => !label || k.label === label).map(k => roles[Number(k.id.slice(1))]);
}
const r9 = nine.good.concat(nine.evil);
const r10 = ten.good.concat(ten.evil);
assert(sees(r9, 'merlin', '壞人').sort().join() === 'assassin,morgana,unfaithful', '9 Merlin sees three marks');
assert(!sees(r9, 'merlin').includes('mordred'), '9 Merlin does not see Mordred');
assert(sees(r10, 'merlin', '壞人').sort().join() === 'assassin,morgana,oberon,unfaithful', '10 Merlin sees four marks');
assert(sees(r10, 'unfaithful').join() === 'assassin', 'servant sees only the Assassin');
assert(!sees(r10, 'assassin').includes('unfaithful') && !sees(r10, 'morgana').includes('unfaithful') && sees(r10, 'oberon').length === 0, 'evil does not see the servant');
assert(sees(r10, 'percival').sort().join() === 'merlin,morgana', 'Percival is unchanged');

function mk(i) {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  const c = { s, st: null, pid: 'uf' + i + Math.random().toString(36).slice(2, 8) };
  c.emit = (e, d) => new Promise(r => s.emit(e, d, r));
  c.act = (t, d) => c.emit('act', { type: t, data: d });
  s.on('state', st => { c.st = st; });
  c.ready = new Promise(r => s.on('connect', async () => { await c.emit('hello', { pid: c.pid, name: '騎士' + (i + 1), avatar: ['fox', 'panda', 'duck', 'squirrel', 'hedgehog', 'bunny', 'bear', 'redpanda', 'otter', 'hamster'][i] }); r(); }));
  return c;
}
async function until(fn, ms = 8000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (fn()) return; await sleep(25); }
  throw new Error('timeout');
}
async function room(n, settings) {
  const cs = Array.from({ length: n }, (_, i) => mk(i));
  await Promise.all(cs.map(c => c.ready));
  const made = await cs[0].emit('create');
  assert((await cs[0].act('capacity', { n })).ok, 'capacity ' + n);
  const set = await cs[0].act('settings', settings);
  assert(set.ok, 'settings ' + JSON.stringify(set));
  for (let i = 1; i < n; i++) {
    await cs[i].emit('join', { code: made.room });
    assert((await cs[i].act('sit', { seat: i + 1 })).ok, 'sit ' + (i + 1));
  }
  await until(() => cs[0].st && cs[0].st.seated === n);
  return cs;
}
function roleMap(cs) {
  const map = {};
  cs.forEach(c => { map[c.st.game.me.role] = (map[c.st.game.me.role] || 0) + 1; });
  return map;
}
async function toAssassin(cs) {
  const by = id => cs.find(c => c.st.meId === id);
  for (let step = 0; step < 40; step++) {
    const g = cs[0].st.game;
    if (g.phase === 'assassin' || g.phase === 'end') return g.phase;
    if (g.phase === 'team') {
      const leader = by(g.leaderId);
      const team = g.seats.map(s => s.id).slice(0, g.teamSizes[g.round]);
      assert((await leader.act('propose', { team })).ok, 'propose');
      await until(() => cs[0].st.game.phase === 'vote');
    } else if (g.phase === 'vote') {
      await Promise.all(cs.map(c => c.act('vote', { approve: true })));
      await until(() => cs[0].st.game.phase !== 'vote');
    } else if (g.phase === 'quest') {
      await Promise.all(g.team.map(id => by(id).act('quest', { success: true })));
      await until(() => cs[0].st.game.phase !== 'quest');
    } else if (g.phase === 'lady') {
      const holder = by(g.ladyId);
      const t = g.seats.find(s => s.id !== g.ladyId && !(g.ladyUsed || []).includes(s.id));
      assert((await holder.act('lady', { id: t.id })).ok, 'lady');
      await until(() => cs[0].st.game.phase !== 'lady');
    } else throw new Error('unexpected ' + g.phase);
  }
  throw new Error('did not reach assassin');
}

(async () => {
  const fs = require('fs');
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(DATA, { recursive: true });
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0', KEEPALIVE: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const stop = () => { try { srv.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', stop);
  try {
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('server')), 8000);
      srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
    });

    const gate = await room(8, {});
    const denied = await gate[0].act('capacity', { n: 7 });
    assert(denied.ok, 'standard still allows 7');
    const board = await gate[0].act('settings', { board: 'unfaithful' });
    assert(board.ok, 'pick board ' + JSON.stringify(board));
    await until(() => gate[0].st.capacity === 10 && gate[0].st.settings.board === 'unfaithful');
    assert(gate[0].st.preset.good.includes('unfaithful') && gate[0].st.preset.evil.includes('oberon'), 'switching from 8 snaps to the 10 lineup');
    const badN = await gate[0].act('capacity', { n: 8 });
    assert(badN.error && badN.error.includes('9 或 10'), '8 is rejected on this board');
    const badL = await gate[0].act('settings', { lancelot: true });
    assert(badL.error && badL.error.includes('蘭斯洛特'), 'Lancelot cannot be combined');
    assert((await gate[0].act('settings', { lady: true, excalibur: true })).ok, 'Lady and Excalibur stay available');
    assert((await gate[0].act('capacity', { n: 9 })).ok, '9 is allowed');
    await until(() => gate[0].st.capacity === 9 && gate[0].st.preset.evil.length === 3 && !gate[0].st.preset.evil.includes('oberon'));
    gate.forEach(c => c.s.close());

    // Lady sees good. Fail card is rejected. Merlin and the servant see the private marks.
    let cs = await room(9, { board: 'unfaithful', lady: true, excalibur: false, lancelot: false });
    assert((await cs[0].act('start')).ok, '9 starts');
    await until(() => cs.every(c => c.st.game && c.st.game.me));
    const dealt = roleMap(cs);
    assert(dealt.unfaithful === 1 && dealt.servant === 3 && dealt.mordred === 1 && dealt.morgana === 1 && dealt.assassin === 1 && !dealt.oberon, 'dealt 9 matches the table ' + JSON.stringify(dealt));
    assert(cs.every(c => c.st.game.seats.every(s => s.role === undefined)), 'roles stay private');
    const uf = cs.find(c => c.st.game.me.role === 'unfaithful');
    const merlin = cs.find(c => c.st.game.me.role === 'merlin');
    const assassin = cs.find(c => c.st.game.me.role === 'assassin');
    const mordred = cs.find(c => c.st.game.me.role === 'mordred');
    assert(merlin.st.game.me.knows.filter(k => k.label === '壞人').length === 3, 'live 9 Merlin has three 壞人');
    assert(!merlin.st.game.me.knows.some(k => k.id === mordred.st.meId), 'live Merlin hides Mordred');
    assert(merlin.st.game.me.knows.some(k => k.id === uf.st.meId && k.label === '壞人'), 'Merlin marks the servant as 壞人');
    assert(uf.st.game.me.knows.length === 1 && uf.st.game.me.knows[0].id === assassin.st.meId && uf.st.game.me.knows[0].label === '刺客', 'servant sees the Assassin');
    assert(!assassin.st.game.me.knows.some(k => k.id === uf.st.meId), 'Assassin does not see the servant');
    assert(uf.st.game.me.canFail === false && uf.st.game.me.side === 'good', 'client is told success-only and good camp');
    const g0 = cs[0].st.game;
    const leader = cs.find(c => c.st.meId === g0.leaderId);
    const team = g0.seats.map(s => s.id).slice(0, g0.teamSizes[0]);
    if (!team.includes(uf.st.meId)) team[0] = uf.st.meId;
    assert((await leader.act('propose', { team })).ok, 'team with servant');
    await until(() => cs[0].st.game.phase === 'vote');
    await Promise.all(cs.map(c => c.act('vote', { approve: true })));
    await until(() => cs[0].st.game.phase === 'quest');
    const rejected = await uf.act('quest', { success: false });
    assert(rejected.error && rejected.error.includes('成功'), 'server rejects a failure card');
    assert((await uf.act('quest', { success: true })).ok, 'success card is accepted');
    cs.forEach(c => c.s.close());

    cs = await room(9, { board: 'unfaithful', lady: true, excalibur: false });
    assert((await cs[0].act('start')).ok, 'lady game starts');
    await until(() => cs.every(c => c.st.game && c.st.game.me));
    const uf2 = cs.find(c => c.st.game.me.role === 'unfaithful');
    const evil2 = cs.find(c => c.st.game.me.role === 'morgana');
    const by = id => cs.find(c => c.st.meId === id);
    for (let guard = 0; guard < 20 && cs[0].st.game.phase !== 'lady'; guard++) {
      const g = cs[0].st.game;
      if (g.phase === 'team') {
        const leader = by(g.leaderId);
        await leader.act('propose', { team: g.seats.map(s => s.id).slice(0, g.teamSizes[g.round]) });
        await until(() => cs[0].st.game.phase === 'vote');
      } else if (g.phase === 'vote') {
        await Promise.all(cs.map(c => c.act('vote', { approve: true })));
        await until(() => cs[0].st.game.phase !== 'vote');
      } else if (g.phase === 'quest') {
        await Promise.all(g.team.map(id => by(id).act('quest', { success: true })));
        await until(() => cs[0].st.game.phase !== 'quest');
      } else throw new Error('lady path ' + g.phase);
    }
    assert(cs[0].st.game.phase === 'lady', 'Lady phase opens');
    let holder = by(cs[0].st.game.ladyId);
    if (holder.st.meId === uf2.st.meId) {
      const pass = cs.find(c => c.st.game.me.role === 'servant');
      assert((await holder.act('lady', { id: pass.st.meId })).ok, 'holder passes Lady off the servant');
      await until(() => cs[0].st.game.phase !== 'lady');
      for (let guard = 0; guard < 20 && cs[0].st.game.phase !== 'lady'; guard++) {
        const g = cs[0].st.game;
        if (g.phase === 'team') {
          await by(g.leaderId).act('propose', { team: g.seats.map(s => s.id).slice(0, g.teamSizes[g.round]) });
          await until(() => cs[0].st.game.phase === 'vote');
        } else if (g.phase === 'vote') {
          await Promise.all(cs.map(c => c.act('vote', { approve: true })));
          await until(() => cs[0].st.game.phase !== 'vote');
        } else if (g.phase === 'quest') {
          await Promise.all(g.team.map(id => by(id).act('quest', { success: true })));
          await until(() => cs[0].st.game.phase !== 'quest');
        }
      }
      holder = by(cs[0].st.game.ladyId);
    }
    assert(holder.st.meId !== uf2.st.meId, 'someone else holds Lady');
    assert((await holder.act('lady', { id: uf2.st.meId })).ok, 'Lady inspects the servant');
    await until(() => holder.st.game.ladyLog.some(l => l.target === uf2.st.meId && l.side));
    const mine = holder.st.game.ladyLog.find(l => l.target === uf2.st.meId);
    assert(mine.side === 'good', 'Lady records the servant as good, not the red evil result');
    assert(cs.filter(c => c !== holder).every(c => (c.st.game.ladyLog || []).every(l => l.side === undefined)), 'other players do not receive the Lady side');
    // Next Lady use, after another quest, still paints a real evildoer evil.
    for (let guard = 0; guard < 20 && cs[0].st.game.phase !== 'lady'; guard++) {
      const g = cs[0].st.game;
      if (g.phase === 'team') {
        await by(g.leaderId).act('propose', { team: g.seats.map(s => s.id).slice(0, g.teamSizes[g.round]) });
        await until(() => cs[0].st.game.phase === 'vote');
      } else if (g.phase === 'vote') {
        await Promise.all(cs.map(c => c.act('vote', { approve: true })));
        await until(() => cs[0].st.game.phase !== 'vote');
      } else if (g.phase === 'quest') {
        await Promise.all(g.team.map(id => by(id).act('quest', { success: true })));
        await until(() => cs[0].st.game.phase !== 'quest');
      } else if (g.phase === 'assassin' || g.phase === 'end') break;
    }
    if (cs[0].st.game.phase === 'lady') {
      const holder2 = by(cs[0].st.game.ladyId);
      if (cs[0].st.game.ladyUsed.includes(evil2.st.meId) === false && holder2.st.meId !== evil2.st.meId) {
        assert((await holder2.act('lady', { id: evil2.st.meId })).ok, 'Lady inspects Morgana');
        await until(() => holder2.st.game.ladyLog.some(l => l.target === evil2.st.meId && l.side === 'evil'));
        assert(holder2.st.game.ladyLog.some(l => l.target === evil2.st.meId && l.side === 'evil'), 'Morgana is still the full evil result');
      }
    }
    cs.forEach(c => c.s.close());

    async function reach(label) {
      const group = await room(9, { board: 'unfaithful', lady: false, excalibur: false });
      assert((await group[0].act('start')).ok, label + ' starts');
      await until(() => group.every(c => c.st.game && c.st.game.me));
      assert(await toAssassin(group) === 'assassin', label + ' reaches assassination');
      assert(group[0].st.game.servantHunt === 'choose', label + ' opens on the optional identify step');
      return group;
    }

    // Wrong guess does not spend the assassination and does not name the guess.
    cs = await reach('miss');
    const as = cs.find(c => c.st.game.me.role === 'assassin');
    const servant = cs.find(c => c.st.game.me.role === 'unfaithful');
    const loyal = cs.find(c => c.st.game.me.role === 'servant');
    const other = cs.find(c => c !== as && c.st.game.me.role !== 'assassin');
    assert((await other.act('identify', { id: loyal.st.meId })).error, 'only the Assassin may identify');
    assert((await as.act('identify', { id: as.st.meId })).error, 'cannot identify self');
    assert((await as.act('assassinate', { id: loyal.st.meId })).error, 'cannot kill before choosing');
    assert((await as.act('identify', { id: loyal.st.meId })).ok, 'wrong identify');
    await until(() => cs.every(c => c.st.game.servantHunt === 'kill' && c.st.game.identifyResult === 'miss'));
    assert(cs.every(c => !c.st.game.defectorId && c.st.lastEvent && c.st.lastEvent.hit === false && c.st.lastEvent.id == null && c.st.lastEvent.name == null), 'wrong guess is not named');
    assert(cs.every(c => c.st.game.phase !== 'end' && c.st.game.seats.every(s => s.role === undefined)), 'wrong guess does not end the game or reveal roles');
    assert((await servant.act('assassinate', { id: loyal.st.meId })).error, 'servant does not take the knife after a miss');
    const merlinP = cs.find(c => c.st.game.me.role === 'merlin');
    assert((await as.act('assassinate', { id: loyal.st.meId })).ok, 'Assassin still kills after a miss');
    await until(() => cs[0].st.game.phase === 'end');
    assert(cs[0].st.game.winner === 'good', 'missed Merlin means good wins');
    const servantEnd = cs[0].st.game.seats.find(s => s.role === 'unfaithful');
    assert(servantEnd.side === 'good' && servantEnd.winsWith === 'evil', 'camp stays good and the stake is evil');
    assert(!cs[0].st.game.scores[servant.st.meId].items.some(it => it[0] === '勝利'), 'servant does not get the win when good wins');
    assert(cs[0].st.game.scores[merlinP.st.meId].items.some(it => it[0] === '勝利'), 'Merlin does get the win');
    cs.forEach(c => c.s.close());

    // Skip, then the Assassin kills Merlin. Evil wins, so the servant wins too.
    cs = await reach('skip');
    const as2 = cs.find(c => c.st.game.me.role === 'assassin');
    const servant2 = cs.find(c => c.st.game.me.role === 'unfaithful');
    const merlin2 = cs.find(c => c.st.game.me.role === 'merlin');
    assert((await servant2.act('skipidentify')).error, 'servant cannot skip');
    assert((await as2.act('skipidentify')).ok, 'Assassin skips');
    await until(() => cs[0].st.game.identifyResult === 'skip' && cs[0].st.game.servantHunt === 'kill');
    assert((await as2.act('assassinate', { id: merlin2.st.meId })).ok, 'skip still allows the kill');
    await until(() => cs[0].st.game.phase === 'end');
    assert(cs[0].st.game.winner === 'evil' && cs[0].st.game.assassinBy === 'assassin', 'skip keeps the Assassin as the killer');
    assert(cs[0].st.game.scores[servant2.st.meId].items.some(it => it[0] === '勝利'), 'servant wins when evil wins');
    assert(!cs[0].st.game.scores[merlin2.st.meId].items.some(it => it[0] === '勝利'), 'Merlin loses when evil wins');
    cs.forEach(c => c.s.close());

    // Correct identify: servant kills immediately, Assassin cannot.
    cs = await reach('hit');
    const as3 = cs.find(c => c.st.game.me.role === 'assassin');
    const servant3 = cs.find(c => c.st.game.me.role === 'unfaithful');
    const merlin3 = cs.find(c => c.st.game.me.role === 'merlin');
    assert((await as3.act('identify', { id: servant3.st.meId })).ok, 'correct identify');
    await until(() => cs[0].st.game.defectorId === servant3.st.meId && cs[0].st.game.identifyResult === 'hit');
    assert((await as3.act('assassinate', { id: merlin3.st.meId })).error, 'Assassin does not kill after a hit');
    assert((await servant3.act('assassinate', { id: servant3.st.meId })).error, 'servant cannot target self');
    assert((await servant3.act('assassinate', { id: merlin3.st.meId })).ok, 'servant kills at once');
    await until(() => cs[0].st.game.phase === 'end');
    assert(cs[0].st.game.winner === 'evil' && cs[0].st.game.assassinBy === 'unfaithful', 'servant carried out the kill');
    assert(cs[0].st.game.scores[servant3.st.meId].items.some(it => it[0] === '勝利'), 'defecting servant still wins with evil');
    const shown = cs[0].st.game.seats.find(s => s.id === servant3.st.meId);
    assert(shown.side === 'good' && shown.role === 'unfaithful', 'recap camp stays good');
    cs.forEach(c => c.s.close());

    // 10 player table includes Oberon and four Merlin marks.
    cs = await room(10, { board: 'unfaithful', lady: false, excalibur: false });
    assert((await cs[0].act('start')).ok, '10 starts');
    await until(() => cs.every(c => c.st.game && c.st.game.me));
    const dealt10 = roleMap(cs);
    assert(dealt10.oberon === 1 && dealt10.unfaithful === 1 && dealt10.servant === 3 && EVIL_COUNT[10] === 4, '10 lineup ' + JSON.stringify(dealt10));
    const m10 = cs.find(c => c.st.game.me.role === 'merlin');
    assert(m10.st.game.me.knows.filter(k => k.label === '壞人').length === 4, 'live 10 Merlin has four 壞人');
    cs.forEach(c => c.s.close());

    console.log('UNFAITHFUL TESTS PASSED');
    process.exit(0);
  } finally {
    stop();
  }
})().catch(e => { console.error('FAILED', e); process.exit(1); });
