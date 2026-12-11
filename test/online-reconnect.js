// Online (網殺) Stage 2 — disconnect / reconnect:
//  * 45s seat retention (env-shortened): the seat shows 「重連中」 after the
//    short grace, and is released only after RECONNECT_MS (online mode only).
//  * A confirmed-gone player defaults their pending vote (reject) / quest
//    card (success) at once, so the phase settles early instead of waiting
//    out the full clock. Speaking skips the gone player.
//  * Reconnecting with the same pid restores the full current state
//    (phase, deadline, round, own role) without re-entering the room.
//  * Face-to-face keeps the old behaviour: seats are never released on a
//    socket drop.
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
  const data = '/tmp/av-online-reconnect-' + port + '-' + process.pid;
  fs.mkdirSync(data, { recursive: true });
  const srv = track(spawn(process.execPath, ['server.js'], { cwd: ROOT, detached: true, env: { ...process.env, PORT: String(port), DATA_DIR: data, DATABASE_URL: '', PURGE_TEST_DATA: '0', KEEPALIVE: '0', FORCE_LEADER: '0', ...env, FORCE_LEADER_TEST: '1' }, stdio: ['ignore', 'pipe', 'pipe'] }));
  let log = ''; srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
  return (async () => {
    const t0 = Date.now();
    while (!/on :/.test(log)) { if (Date.now() - t0 > 8000) throw new Error(log.slice(-400) || 'server'); await sleep(40); }
    return { url: 'http://127.0.0.1:' + port, srv };
  })();
}
async function mk(url, name, pid) {
  pid = pid || ('rc' + name + Math.random().toString(36).slice(2, 8));
  const s = io(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  const c = { s, st: null, pid };
  s.on('state', st => { c.st = st; });
  c.emit = (e, d) => new Promise(r => s.emit(e, d, r));
  c.act = (t, d) => c.emit('act', { type: t, data: d });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('connect')), 8000); s.on('connect', () => { clearTimeout(t); res(); }); });
  await c.emit('hello', { pid, name, avatar: 'fox' });
  return c;
}
async function until(fn, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (fn()) return; await sleep(30); }
  throw new Error('timeout waiting for condition');
}
function seatOf(st, meId) { return (st.seats || []).find(s => s.id === meId); }
function gameSeatOf(st, meId) { return (st.game && st.game.seats || []).find(s => s.id === meId); }
function leaderClient(cs) {
  const lid = cs[0].st.game.leaderId;
  return cs.find(c => c.st.meId === lid);
}
function teamOf(st) {
  const size = st.game.teamSizes[st.game.round];
  return st.game.seats.slice(0, size).map(s => s.id);
}
async function waitSelect(host) {
  await until(() => host.st.floor && host.st.floor.status === 'select', 8000);
}
(async () => {
  const base = 3550 + (process.pid % 100);
  // ---- Server 1: short clocks, 45s window shortened to 2s, grace 200ms ----
  const { url } = await boot(base, {
    PHASE_NIGHT_MS: '400', PHASE_VOTE_MS: '400', PHASE_QUEST_MS: '400',
    PHASE_ASSASSIN_MS: '400', PHASE_END_MS: '400', TEAM_DISCUSS_MS: '5000',
    PRESENCE_GRACE_MS: '200', RECONNECT_MS: '2000', SPEAK_MS: '30000',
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
  await until(() => host.st && host.st.seated === 5);

  // A. Lobby: disconnect -> 「重連中」 after the grace, seat kept; reconnect
  //    with the same pid restores the seat.
  const p2 = cs[1];
  p2.s.disconnect();
  await until(() => { const s = seatOf(host.st, p2.st.meId); return s && s.online === false && s.reconnecting === true; }, 3000);
  assert(seatOf(host.st, p2.st.meId) && !seatOf(host.st, p2.st.meId).empty, 'seat is kept while reconnecting');
  assert(host.st.seated === 5, 'members are kept while reconnecting');
  const p2b = await mk(url, '五2', p2.pid);
  // A re-hello does not guarantee the first state has landed yet.
  await until(() => p2b.st, 5000);
  await until(() => { const s = seatOf(host.st, p2.st.meId); return s && s.online === true && !s.reconnecting; }, 3000);
  assert(p2b.st.mySeat === 2, 'reconnected player keeps their seat');
  assert(p2b.st.code === room, 'reconnected player is back in the same room');
  cs[1] = p2b;

  // B. Lobby: still gone after the 45s window (2s here) -> seat released.
  const p3 = cs[2];
  p3.s.disconnect();
  await until(() => host.st.seats[2] && host.st.seats[2].empty === true, 5000);
  assert(host.st.seated === 4, 'seat is released after the reconnect window');

  // C. Face-to-face: a dropped player is NEVER released, even past the window.
  const h2 = await mk(url, '面主');
  const room2 = (await h2.emit('create', { mic: false })).room;
  const q2 = await mk(url, '面二');
  await q2.emit('join', { code: room2 });
  assert((await q2.act('sit', { seat: 2 })).ok, 'face-to-face sit');
  await until(() => h2.st && h2.st.seated === 2);
  q2.s.disconnect();
  await sleep(3000); // past RECONNECT_MS (2s)
  assert(h2.st.seats[1] && !h2.st.seats[1].empty, 'face-to-face seat is kept past the window');
  assert(h2.st.seated === 2, 'face-to-face members are kept past the window');

  // H. Host transfer: the host drops, the seat is released, the next online
  //    seated player becomes host.
  const hx = await mk(url, '轉主');
  const room3 = (await hx.emit('create', { mic: true })).room;
  const px = await mk(url, '轉二');
  await px.emit('join', { code: room3 });
  assert((await px.act('sit', { seat: 2 })).ok, 'transfer-room sit');
  await until(() => px.st && px.st.seated === 2);
  const oldHostId = hx.st.meId;
  hx.s.disconnect();
  await until(() => px.st.hostId === px.st.meId, 5000);
  assert(px.st.hostId !== oldHostId, 'host moves to the next online seated player');

  // E. Speaking skip: the current speaker drops mid-discussion; the floor
  //    moves on instead of waiting out the turn.
  const p3b = await mk(url, '五3b');
  await p3b.emit('join', { code: room });
  assert((await p3b.act('sit', { seat: 3 })).ok, 'rejoin released seat');
  cs[2] = p3b;
  await until(() => host.st.seated === 5);
  assert((await host.act('start')).ok, 'start');
  await until(() => host.st && host.st.game && host.st.game.phase === 'team', 5000);
  await until(() => p2b.st.floor && p2b.st.floor.status === 'speak' && p2b.st.floor.speaker, 5000);
  const oldSpeaker = p2b.st.floor.speaker;
  const speakerClient = cs.find(c => c.st.meId === oldSpeaker);
  assert(speakerClient, 'current speaker is one of the test clients');
  const observer = cs.find(c => c !== speakerClient && c.s.connected) || p2b;
  speakerClient.s.disconnect();
  await until(() => observer.st.floor && observer.st.floor.speaker !== oldSpeaker, 5000);
  assert(observer.st.floor.speaker !== null || observer.st.floor.status === 'select', 'floor skips the gone speaker');

  // ---- Server 2: long vote/quest clocks, so early defaults are provable ----
  const { url: url2 } = await boot(base + 100, {
    PHASE_NIGHT_MS: '400', PHASE_VOTE_MS: '30000', PHASE_QUEST_MS: '30000',
    PHASE_ASSASSIN_MS: '400', PHASE_END_MS: '400', TEAM_DISCUSS_MS: '400',
    PRESENCE_GRACE_MS: '200', RECONNECT_MS: '60000', SPEAK_MS: '30000',
  });
  const h = await mk(url2, '主');
  const roomB = (await h.emit('create', { mic: true })).room;
  assert((await h.act('capacity', { n: 5 })).ok, 'server2 capacity 5');
  const ds = [h];
  for (let i = 2; i <= 5; i++) {
    const p = await mk(url2, '乙' + i);
    await p.emit('join', { code: roomB });
    assert((await p.act('sit', { seat: i })).ok, 'server2 sit ' + i);
    ds.push(p);
  }
  assert((await h.act('start')).ok, 'server2 start');
  await until(() => h.st && h.st.game && h.st.game.phase === 'team', 5000);

  // D. Vote: everyone but p4 approves, then p4 drops -> their vote defaults
  //    to reject at once and the ballot settles long before the 30s clock.
  let lead = leaderClient(ds);
  await waitSelect(h);
  assert((await lead.act('propose', { team: teamOf(lead.st) })).ok, 'propose round 0');
  await until(() => h.st.game.phase === 'vote');
  const p4 = ds[3];
  for (const c of ds) if (c !== p4) assert((await c.act('vote', { approve: true })).ok, 'approve');
  p4.s.disconnect();
  await until(() => h.st.game.phase === 'quest', 5000);
  assert(h.st.game.rounds[0][0].votes[p4.st.meId] === false, 'gone voter defaults to reject');
  assert(h.st.game.rounds[0][0].approved === true, 'ballot settles approved with the default');

  // F. Quest: the team plays success except p2, who drops -> their card
  //    defaults to success at once and the quest resolves early.
  const teamIds = h.st.game.team;
  const p2d = ds.find(c => teamIds.includes(c.st.meId) && c !== h);
  assert(p2d, 'a non-host team member exists');
  for (const c of ds) {
    if (c === p2d || !teamIds.includes(c.st.meId)) continue;
    assert((await c.act('quest', { card: 'success' })).ok, 'play success');
  }
  p2d.s.disconnect();
  await until(() => h.st.game.phase === 'team' && h.st.game.round === 1, 5000);
  assert(h.st.game.quests[0] && h.st.game.quests[0].success === true, 'gone team member defaults to success');

  // Reconnect the two players whose sockets died in D/F, so the round-1
  // leader (whoever it is) is alive to propose. Their defaulted vote /
  // quest card stands; the seat and role are kept.
  const p4b = await mk(url2, '乙4', p4.pid);
  const p2e = await mk(url2, '乙2', p2d.pid);
  ds[3] = p4b; ds[1] = p2e;
  // A fresh hello does not guarantee the first state has landed yet; wait
  // for it before anyone reads these clients' state.
  await until(() => p4b.st && p2e.st, 5000);
  await until(() => h.st.game.seats.every(s => s.online === true), 5000);

  // G. Reconnect mid-game: p3 drops during the round-1 vote, then comes back
  //    with the same pid and sees the same phase, deadline, round and role.
  lead = leaderClient(ds);
  await waitSelect(h);
  assert((await lead.act('propose', { team: teamOf(lead.st) })).ok, 'propose round 1');
  await until(() => h.st.game.phase === 'vote');
  const p3d = ds[2];
  const roleBefore = p3d.st.game.me.role;
  assert(roleBefore, 'role known before the drop');
  p3d.s.disconnect();
  const p3e = await mk(url2, '乙3', p3d.pid);
  await until(() => p3e.st && p3e.st.game && p3e.st.game.phase === 'vote', 5000);
  assert(p3e.st.game.me.role === roleBefore, 'reconnected player sees the same role');
  assert(p3e.st.game.round === 1, 'reconnected player sees the same round');
  assert(p3e.st.game.phaseEndsAt > Date.now(), 'reconnected player sees the live deadline');
  assert(p3e.st.mySeat, 'reconnected player is still seated');
  await until(() => { const s = gameSeatOf(h.st, p3d.st.meId); return s && s.online === true; }, 5000);

  // Frontend: the 「重連中」 pill exists in the round-table render + CSS.
  const appSrc = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
  const indexSrc = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  assert(appSrc.includes('重連中'), 'round table renders a reconnecting label');
  assert(appSrc.includes('recon-pill'), 'reconnecting pill class is used');
  assert(appSrc.includes('s.reconnecting'), 'seat render reads the reconnecting flag');
  assert(cssSrc.includes('.recon-pill'), 'reconnecting pill is styled');
  assert(indexSrc.includes('app.js?v=143'), 'index.html loads app.js v141');
  assert(indexSrc.includes('style.css?v=123'), 'index.html loads style.css v123');

  console.log('online-reconnect tests passed');
  killAll();
  process.exit(0);
})().catch(e => { console.error(e); killAll(); process.exit(1); });
