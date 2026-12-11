// Online (網殺) Stage 4 — speaking modes + host controls:
//  * Turn mode: default 60s per speaker, host-adjustable 30/45/60/90/120s,
//    timeout auto-handover in seat order, early handover by the speaker.
//  * Hand mode: host/captain grants the mic, default 45s per grant,
//    max 2 raises per player per round, grant expiry revokes the mic.
//  * Open mode: whole-round clock (host-adjustable, or unlimited), the
//    leader can propose at any time.
//  * Host controls during TEAM discussion: ＋15 秒, skip speaker, jump to vote.
//  * Face-to-face keeps the old untimed flow: no floor, no clock, the leader
//    proposes immediately. Timers live in module-level maps, never on the
//    game object (a Timeout would break JSON serialisation).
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
  const data = '/tmp/av-online-speaking-' + port + '-' + process.pid;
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
  pid = pid || ('sp' + name + Math.random().toString(36).slice(2, 8));
  const s = io(url, { transports: ['websocket'], forceNew: true, reconnection: false });
  const c = { s, st: null, pid, voice: [] };
  s.on('state', st => { c.st = st; });
  s.on('voice:state', m => c.voice.push(m));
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
function leaderClient(cs) {
  const lid = cs[0].st.game.leaderId;
  return cs.find(c => c.st.meId === lid);
}
function teamOf(st) {
  const size = st.game.teamSizes[st.game.round];
  return st.game.seats.slice(0, size).map(s => s.id);
}
async function seatGame(url, mic, n = 5) {
  const host = await mk(url, '主');
  const room = (await host.emit('create', { mic })).room;
  assert((await host.act('capacity', { n })).ok, 'capacity ' + n);
  const cs = [host];
  for (let i = 2; i <= n; i++) {
    const p = await mk(url, '座' + i);
    await p.emit('join', { code: room });
    assert((await p.act('sit', { seat: i })).ok, 'sit ' + i);
    cs.push(p);
  }
  return { host, cs, room };
}

(async () => {
  const base = 3650 + (process.pid % 100);
  // ---- Server 1: scripted durations (no SPEAK_MS env, so room settings rule) ----
  const { url } = await boot(base, {
    PHASE_NIGHT_MS: '400', PHASE_VOTE_MS: '400', PHASE_QUEST_MS: '400',
    PHASE_ASSASSIN_MS: '400', PHASE_END_MS: '400', TEAM_DISCUSS_MS: '60000',
    PRESENCE_GRACE_MS: '200', RECONNECT_MS: '60000',
  });
  const { host, cs } = await seatGame(url, true);
  assert((await host.act('start')).ok, 'start');
  await until(() => host.st && host.st.game && host.st.game.phase === 'team', 5000);
  await until(() => host.st.floor && host.st.floor.status === 'speak' && host.st.floor.speaker, 5000);

  // Turn mode: the spec default is 60s per speaker.
  assert(host.st.floor.ms === 60000, 'turn default is 60s per speaker, got ' + host.st.floor.ms);
  assert(host.st.floor.deadline - Date.now() > 55000, 'first speaker gets a fresh 60s');

  // Host-adjustable durations: 45s applies to the next speaker, not the
  // one already talking. Invalid values and non-hosts are refused.
  assert((await host.act('settings', { speakSecs: 45 })).ok, 'host sets 45s');
  await until(() => host.st.settings && host.st.settings.speakSecs === 45, 4000);
  assert(host.st.settings.speakSecs === 45, 'setting is stored on the room');
  assert(host.st.floor.ms === 60000, 'the current speaker keeps the old budget');
  assert((await host.act('settings', { speakSecs: 999 })).error, 'invalid duration refused');
  assert((await cs[1].act('settings', { speakSecs: 30 })).error, 'non-host cannot set durations');
  const first = cs.find(c => c.st.meId === host.st.floor.speaker);
  assert((await first.act('floor', { op: 'end', token: host.st.floor.token })).ok, 'speaker hands over early');
  await until(() => host.st.floor && host.st.floor.index === 1, 4000);
  assert(host.st.floor.ms === 45000, 'the next speaker gets the new 45s budget');
  assert(host.st.floor.speaker === host.st.floor.order[1], 'handover follows seat order');

  // Host ＋15 秒: the deadline moves ~15s, the token stays so the speaker's
  // own 結束發言 button keeps working.
  const tok = host.st.floor.token;
  const dlBefore = host.st.floor.deadline;
  assert((await cs[1].act('floor', { op: 'add15', token: tok })).error, 'non-host cannot add time');
  assert((await host.act('floor', { op: 'add15', token: tok })).ok, 'host adds 15s');
  await sleep(60);
  const dlAfter = host.st.floor.deadline;
  assert(dlAfter - dlBefore > 14000 && dlAfter - dlBefore < 16000, 'deadline moves about 15s, got ' + (dlAfter - dlBefore));
  assert(host.st.floor.token === tok, 'adding time keeps the token');

  // Host skip: the next speaker starts a fresh turn.
  const cur = host.st.floor.speaker;
  assert((await host.act('floor', { op: 'skip', token: host.st.floor.token })).ok, 'host skips');
  await until(() => host.st.floor && host.st.floor.speaker !== cur, 4000);
  assert(host.st.floor.index === 2, 'skip moves one speaker on');

  // Mode switching is live and host-only.
  assert((await cs[1].act('settings', { voice: 'hand' })).error, 'non-host cannot switch modes');
  assert((await host.act('settings', { voice: 'nope' })).error, 'invalid mode refused');
  assert((await host.act('settings', { voice: 'hand' })).ok, 'host switches to hand mode');
  await until(() => host.st && host.st.floor == null && host.st.settings.voice === 'hand', 4000);
  assert(host.st.grant == null, 'no grant yet in hand mode');

  // Raise limits: 2 raises per player per round; the third is refused.
  const a = cs[1], b = cs[2], cc = cs[3];
  assert((await a.act('hand', { up: true })).ok, 'A raises 1st');
  await until(() => host.st.raiseCounts && host.st.raiseCounts[a.st.meId] === 1, 4000);
  assert(host.st.hands.includes(a.st.meId) && host.st.raiseCounts[a.st.meId] === 1, 'first raise counted');
  assert((await a.act('hand', { up: false })).ok, 'A lowers');
  assert((await a.act('hand', { up: true })).ok, 'A raises 2nd');
  await until(() => host.st.raiseCounts && host.st.raiseCounts[a.st.meId] === 2, 4000);
  assert(host.st.raiseCounts[a.st.meId] === 2, 'second raise counted');
  assert((await a.act('hand', { up: false })).ok, 'A lowers again');
  assert((await a.act('hand', { up: true })).error, 'third raise in the round is refused');
  assert((await b.act('hand', { up: true })).ok, 'B raises');
  assert((await cc.act('hand', { up: true })).ok, 'C raises');

  // Grants: the holder can open the mic, nobody else can; re-granting
  // revokes the previous holder; host skip revokes the grant.
  assert((await host.act('grant', { id: a.st.meId })).error, 'cannot grant someone who did not raise');
  assert((await host.act('grant', { id: cc.st.meId })).ok, 'host grants C');
  await until(() => host.st.voiceGrant === cc.st.meId, 4000);
  assert(host.st.grant && host.st.grant.ms === 45000, 'grant defaults to 45s');
  assert(host.st.grant.deadline - Date.now() > 40000, 'grant deadline is about 45s out');
  assert((await cc.emit('voice:mic', { on: true })).ok, 'grant holder can open the mic');
  assert((await b.emit('voice:mic', { on: true })).error, 'a player without the grant cannot open the mic');
  assert((await host.act('grant', { id: b.st.meId })).ok, 'host grants B instead');
  await until(() => host.st.voiceGrant === b.st.meId, 4000);
  assert((await cc.emit('voice:mic', { on: true })).error, 'the revoked holder can no longer open the mic');
  assert((await host.act('floor', { op: 'skip' })).ok, 'host skips the grant holder');
  await until(() => host.st.voiceGrant == null && host.st.grant == null, 4000);
  // A grant consumes the raised hand, so B raises again before re-granting.
  assert((await b.act('hand', { up: true })).ok, 'B raises again');
  await until(() => host.st.raiseCounts && host.st.raiseCounts[b.st.meId] === 2, 4000);
  assert(host.st.raiseCounts[b.st.meId] === 2, 'B second raise counted');

  // Disconnect interplay: a gone grant holder loses the mic at once.
  assert((await host.act('grant', { id: b.st.meId })).ok, 'host grants B again');
  await until(() => host.st.voiceGrant === b.st.meId, 4000);
  b.s.disconnect();
  await until(() => host.st.voiceGrant == null, 4000);
  assert(host.st.voiceGrant == null, 'disconnect revokes the grant');
  const b2 = await mk(url, '座2', b.pid);
  await until(() => b2.st && b2.st.mySeat === 3, 4000);
  cs[2] = b2;

  // Back to turn mode, then 立即進入投票: the floor goes to select and the
  // leader can propose at once. Non-hosts cannot jump.
  assert((await host.act('settings', { voice: 'turn' })).ok, 'host switches back to turn');
  await until(() => host.st.floor && host.st.floor.status === 'speak', 4000);
  assert((await cs[1].act('floor', { op: 'tovote' })).error, 'non-host cannot jump to vote');
  assert((await host.act('floor', { op: 'tovote' })).ok, 'host jumps to vote');
  await until(() => host.st.floor && host.st.floor.status === 'select', 4000);
  const lead = leaderClient(cs);
  assert((await lead.act('propose', { team: teamOf(lead.st) })).ok, 'leader proposes after the jump');

  // Reject the team: a new discussion round starts and raise counts reset.
  await until(() => host.st.game.phase === 'vote', 4000);
  for (const c of cs) assert((await c.act('vote', { approve: false })).ok, 'reject');
  await until(() => host.st.game.phase === 'team' && host.st.game.rejects === 1, 5000);
  await until(() => host.st.floor && host.st.floor.status === 'speak', 4000);
  assert((await host.act('settings', { voice: 'hand' })).ok, 'hand mode again in round 2');
  await until(() => host.st.floor == null, 4000);
  assert((await a.act('hand', { up: true })).ok, 'A can raise again in the new round');
  await until(() => host.st.raiseCounts && host.st.raiseCounts[a.st.meId] === 1, 4000);
  assert(host.st.raiseCounts[a.st.meId] === 1, 'raise counts reset per round');

  // ---- Server 2: fast clocks prove timeout handover + grant expiry ----
  const { url: url2 } = await boot(base + 100, {
    PHASE_NIGHT_MS: '400', PHASE_VOTE_MS: '400', PHASE_QUEST_MS: '400',
    PHASE_ASSASSIN_MS: '400', PHASE_END_MS: '400', TEAM_DISCUSS_MS: '60000',
    PRESENCE_GRACE_MS: '200', RECONNECT_MS: '60000',
    SPEAK_MS: '300', HAND_MS: '400',
  });
  const g2 = await seatGame(url2, true);
  assert((await g2.host.act('start')).ok, 'server2 start');
  await until(() => g2.host.st && g2.host.st.game && g2.host.st.game.phase === 'team', 5000);
  await until(() => g2.host.st.floor && g2.host.st.floor.status === 'speak', 5000);
  const order0 = g2.host.st.floor.order.slice();
  await until(() => g2.host.st.floor && g2.host.st.floor.index === 1, 4000);
  assert(g2.host.st.floor.speaker === order0[1], 'timeout hands over to the next speaker in order');
  assert((await g2.host.act('settings', { voice: 'hand' })).ok, 'server2 hand mode');
  await until(() => g2.host.st.floor == null, 4000);
  const d2 = g2.cs[1];
  assert((await d2.act('hand', { up: true })).ok, 'server2 raise');
  assert((await g2.host.act('grant', { id: d2.st.meId })).ok, 'server2 grant');
  await until(() => g2.host.st.grant, 4000);
  assert(g2.host.st.grant.ms === 400, 'grant uses the short test clock');
  await until(() => g2.host.st.voiceGrant == null && g2.host.st.grant == null, 4000);
  assert(g2.host.st.voiceGrant == null, 'grant expires on its own');

  // ---- Server 3: open mode — round clock, unlimited, propose any time ----
  const { url: url3 } = await boot(base + 200, {
    PHASE_NIGHT_MS: '400', PHASE_VOTE_MS: '400', PHASE_QUEST_MS: '400',
    PHASE_ASSASSIN_MS: '400', PHASE_END_MS: '400', TEAM_DISCUSS_MS: '60000',
    PRESENCE_GRACE_MS: '200', RECONNECT_MS: '60000',
  });
  const o1 = await seatGame(url3, true);
  assert((await o1.host.act('settings', { voice: 'open' })).ok, 'open mode pre-start');
  assert((await o1.host.act('settings', { openSecs: 30 })).ok, 'open round 30s');
  assert((await o1.host.act('start')).ok, 'open start');
  await until(() => o1.host.st && o1.host.st.game && o1.host.st.game.phase === 'team', 5000);
  assert(o1.host.st.floor == null && o1.host.st.grant == null, 'open mode has no floor and no grant');
  const left = o1.host.st.game.phaseEndsAt - Date.now();
  assert(left > 20000 && left <= 31000, 'open round clock is about 30s, got ' + left);
  const olead = leaderClient(o1.cs);
  assert((await olead.act('propose', { team: teamOf(olead.st) })).ok, 'open mode leader proposes without a floor');
  await until(() => o1.host.st.game.phase === 'vote', 4000);

  const o2 = await seatGame(url3, true);
  assert((await o2.host.act('settings', { voice: 'open' })).ok, 'open mode room 2');
  assert((await o2.host.act('settings', { openSecs: 0 })).ok, 'open round unlimited');
  assert((await o2.host.act('start')).ok, 'unlimited start');
  await until(() => o2.host.st && o2.host.st.game && o2.host.st.game.phase === 'team', 5000);
  assert(o2.host.st.game.phaseEndsAt === 0, 'unlimited open mode has no round clock');
  assert((await o2.host.act('floor', { op: 'add15' })).error, 'cannot add time to an unlimited round');
  assert((await o2.host.act('floor', { op: 'tovote' })).ok, 'jump to vote works with no clock');
  const o2lead = leaderClient(o2.cs);
  assert((await o2lead.act('propose', { team: teamOf(o2lead.st) })).ok, 'unlimited leader proposes after the jump');

  // ---- Face-to-face on server 1: the old untimed flow is untouched ----
  const f = await seatGame(url, false);
  assert((await f.host.act('start')).ok, 'face-to-face start');
  await until(() => f.host.st && f.host.st.game, 5000);
  assert(f.host.st.game.phase === 'team', 'face-to-face opens straight in team discussion');
  assert(f.host.st.floor == null, 'face-to-face has no floor');
  assert(f.host.st.game.phaseEndsAt === 0, 'face-to-face has no phase clock');
  assert(f.host.st.grant == null && (f.host.st.hands || []).length === 0, 'face-to-face has no grant state');
  const flead = leaderClient(f.cs);
  assert((await flead.act('propose', { team: teamOf(flead.st) })).ok, 'face-to-face leader proposes immediately');
  assert((await f.host.act('floor', { op: 'add15' })).error, 'face-to-face has no speaker timer to extend');
  assert((await f.host.act('floor', { op: 'tovote' })).error, 'face-to-face has no discussion to jump from');
  // Timers are never on the game object: the pushed state is plain JSON and
  // carries no timer fields.
  const snap = JSON.parse(JSON.stringify(f.host.st));
  assert(!('timer' in (snap.game || {})) && !Object.keys(snap.game || {}).some(k => /timer/i.test(k)), 'no timer lives on the game object');

  // ---- Frontend: the new controls exist and versions are bumped ----
  const appSrc = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
  const voiceSrc = fs.readFileSync(path.join(ROOT, 'public', 'voice.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(ROOT, 'public', 'style.css'), 'utf8');
  const srvSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  const indexSrc = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  assert(appSrc.includes('按住講話'), 'gamebar has a push-to-talk button');
  assert(appSrc.includes('立即進入投票'), 'host panel has jump-to-vote');
  assert(appSrc.includes('＋15 秒'), 'host panel has +15s');
  assert(appSrc.includes('跳過此人發言'), 'host panel has skip-speaker');
  assert(appSrc.includes('grantBar'), 'hand mode renders a grant bar');
  assert(appSrc.includes('openBar'), 'open mode renders a round bar');
  assert(appSrc.includes('speakDurHtml'), 'host duration switcher is rendered');
  assert(voiceSrc.includes('ptt'), 'voice layer exports push-to-talk');
  assert(voiceSrc.includes('連續講咗 45 秒'), 'open-mic 45s hand-over reminder exists');
  assert(voiceSrc.includes('warnOnce'), '10s warning beep exists');
  assert(cssSrc.includes('.speak-durs'), 'duration pills are styled');
  assert(cssSrc.includes('.hands-list'), 'raised-hands list is styled');
  assert(srvSrc.includes('grantTimers = new Map()'), 'grant timers live in a module-level map');
  assert(srvSrc.includes('phaseTimers = new Map()'), 'phase timers live in a module-level map');
  assert(!/room\.game\.\w*[Tt]imer\s*=/.test(srvSrc) && !/g\.\w*[Tt]imer\s*=/.test(srvSrc), 'no timer is ever assigned onto the game object');
  assert(indexSrc.includes('app.js?v=142'), 'index.html loads app.js v141');
  assert(indexSrc.includes('style.css?v=123'), 'index.html loads style.css v123');
  assert(indexSrc.includes('voice.js?v=8'), 'index.html loads voice.js v8');

  console.log('online-speaking tests passed');
  killAll();
  process.exit(0);
})().catch(e => { console.error(e); killAll(); process.exit(1); });
