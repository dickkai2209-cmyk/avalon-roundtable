// Online (網殺) phase clock: NIGHT 15s -> TEAM, TEAM_VOTE 20s auto-reject,
// MISSION_VOTE 15s auto-success, ASSASSIN 30s -> good wins, RESULT 15s ->
// back to the lobby with seats kept. Phase deadlines are pushed to every
// client as game.phaseEndsAt. Durations are shortened via env for the test.
'use strict';
const { spawn } = require('child_process');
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
function boot(port, env) {
  const data = '/tmp/av-online-phase-' + port + '-' + process.pid;
  fs.mkdirSync(data, { recursive: true });
  const srv = track(spawn(process.execPath, ['server.js'], { cwd: ROOT, detached: true, env: { ...process.env, PORT: String(port), DATA_DIR: data, DATABASE_URL: '', PURGE_TEST_DATA: '0', KEEPALIVE: '0', FORCE_LEADER: '0', ...env, FORCE_LEADER_TEST: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }));
  let log = ''; srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
  return (async () => {
    const t0 = Date.now();
    while (!/on :/.test(log)) { if (Date.now() - t0 > 8000) throw new Error(log.slice(-400) || 'server'); await sleep(40); }
    return { url: 'http://127.0.0.1:' + port, srv };
  })();
}
async function mk(url, name) {
  const pid = 'op' + name + Math.random().toString(36).slice(2, 8);
  const s = io(url, { transports: ['websocket'], forceNew: true });
  const c = { s, st: null };
  s.on('state', st => { c.st = st; });
  c.emit = (e, d) => new Promise(r => s.emit(e, d, r));
  c.act = (t, d) => c.emit('act', { type: t, data: d });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('connect')), 8000); s.on('connect', () => { clearTimeout(t); res(); }); });
  await c.emit('hello', { pid, name, avatar: 'fox' });
  c.pid = pid;
  return c;
}
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return; await sleep(30); }
  throw new Error('timeout waiting for condition');
}
function leaderClient(cs) {
  const lid = cs[0].st.game.leaderId;
  return cs.find(c => c.st.meId === lid);
}
function teamOf(st) {
  const size = st.game.teamSizes[st.game.round];
  return st.game.seats.slice(0, size).map(s => s.id);
}
async function waitSelect(host) {
  // Mic-on team discussion runs the speaking floor; the leader can only
  // propose once the floor reaches 'select' (all speakers done, or the team
  // discussion clock forced it there).
  await until(() => host.st.floor && host.st.floor.status === 'select', 8000);
}
(async () => {
  const port = 3450 + (process.pid % 200);
  const { url } = await boot(port, {
    PHASE_NIGHT_MS: '400', PHASE_VOTE_MS: '400', PHASE_QUEST_MS: '400',
    PHASE_ASSASSIN_MS: '400', PHASE_END_MS: '400', TEAM_DISCUSS_MS: '400',
  });
  const host = await mk(url, '主');
  const room = (await host.emit('create', { mic: true })).room;
  assert((await host.act('capacity', { n: 5 })).ok, 'capacity 5');
  const cs = [host];
  for (let i = 2; i <= 5; i++) {
    const p = await mk(url, '五' + i);
    await p.emit('join', { code: room });
    assert((await p.act('sit', { seat: i })).ok, 'sit ' + i);
    cs.push(p);
  }
  assert((await host.act('start')).ok, 'start');
  await until(() => host.st && host.st.game);
  assert(host.st.game.phase === 'night', 'game opens in NIGHT, not team');
  assert(host.st.game.phaseEndsAt > Date.now(), 'NIGHT carries a server deadline');
  // Every player only sees their own role; no full alignment table is pushed.
  for (const c of cs) {
    assert(c.st.game.me && c.st.game.me.role, 'each player sees only their own role');
    assert(!c.st.game.seats.some(s => s.role), 'no other player role is pushed mid-game');
  }
  // NIGHT clock runs out -> TEAM.
  await until(() => host.st.game.phase === 'team', 5000);
  assert(host.st.game.round === 0, 'first discussion opens after night');

  // Vote clock: nobody votes -> everyone defaults to reject.
  let lead = leaderClient(cs);
  await waitSelect(host);
  assert((await lead.act('propose', { team: teamOf(lead.st) })).ok, 'leader proposes 2');
  await until(() => host.st.game.phase === 'vote');
  assert(host.st.game.phaseEndsAt > Date.now(), 'VOTE carries a server deadline');
  assert(host.st.game.voted.length === 0, 'before the clock runs out only "voted / thinking" is visible');
  await until(() => host.st.game.phase === 'team' && host.st.game.rejects === 1, 5000);
  assert(host.st.game.rounds[0].length === 1 && host.st.game.rounds[0][0].approved === false, 'auto-reject settles the ballot and the full vote is then public');

  // Quest clock: propose, approve, then nobody plays -> auto success.
  lead = leaderClient(cs);
  await waitSelect(host);
  assert((await lead.act('propose', { team: teamOf(lead.st) })).ok, 'leader proposes again');
  await until(() => host.st.game.phase === 'vote');
  for (const c of cs) assert((await c.act('vote', { approve: true })).ok, 'all approve');
  await until(() => host.st.game.phase === 'quest');
  assert(host.st.game.phaseEndsAt > Date.now(), 'QUEST carries a server deadline');
  assert(host.st.game.questDone === 0, 'before the clock runs out only "played / thinking" is visible');
  await until(() => host.st.game.phase === 'team' && host.st.game.round === 1, 5000);
  assert(host.st.game.quests[0] && host.st.game.quests[0].success === true, 'auto-success resolves the quest');

  // Two more approved quests -> ASSASSIN.
  for (let q = 1; q <= 2; q++) {
    lead = leaderClient(cs);
    await waitSelect(host);
    assert((await lead.act('propose', { team: teamOf(lead.st) })).ok, 'propose quest ' + (q + 1));
    await until(() => host.st.game.phase === 'vote');
    for (const c of cs) assert((await c.act('vote', { approve: true })).ok, 'approve quest ' + (q + 1));
    await until(() => host.st.game.phase === 'quest');
    for (const c of cs) {
      const onTeam = host.st.game.team.includes(c.st.meId);
      if (onTeam) assert((await c.act('quest', { card: 'success' })).ok, 'play success quest ' + (q + 1));
    }
    await until(() => host.st.game.phase === (q === 2 ? 'assassin' : 'team'), 5000);
  }
  assert(host.st.game.phase === 'assassin', 'three good quests open ASSASSIN');
  assert(host.st.game.phaseEndsAt > Date.now(), 'ASSASSIN carries a server deadline');

  // Assassin clock: nobody assassinates -> good wins, RESULT.
  await until(() => host.st.game.phase === 'end' && host.st.game.winner === 'good', 5000);
  assert(host.st.game.phaseEndsAt > Date.now(), 'RESULT carries a server deadline');
  assert(host.st.game.mvp, 'RESULT settles MVP and scores');

  // RESULT clock: back to the lobby, seats kept.
  await until(() => !host.st.game, 5000);
  assert(host.st.seated === 5, 'seats are kept after the result countdown');
  console.log('online-phase tests passed');
  killAll();
  process.exit(0);
})().catch(e => { console.error(e); killAll(); process.exit(1); });
