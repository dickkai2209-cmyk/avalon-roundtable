// Account deletion (App Store 5.1.1(v)) + reports / blocks (1.2).
// - DELETE /api/account deletes only the caller's own account; GM is
//   refused; a user in a live room gets 409 until they leave; the old
//   token is dead afterwards and the data is really gone from the db.
// - Finished games survive deletion but lose the deleted identity:
//   pid leaves pids, the aligned players entry leaves players, and
//   mvp / runner-up / assassin / scores / review names are scrubbed.
// - Reports: stored, one per reporter+target per 24h, self-report
//   rejected, GM can list and mark handled / dismissed (no ban).
// - Blocks: stored server-side, self-block rejected, unblock works.
const fs = require('fs');
const path = require('path');
const http = require('http');
const { io } = require('socket.io-client');

const PORT = 3499;
const DATA = '/tmp/acct-safety-' + Date.now();
process.env.DATA_DIR = DATA;
process.env.DATABASE_URL = '';
process.env.PORT = String(PORT);
process.env.KEEPALIVE = '0';
process.env.PURGE_TEST_DATA = '0';
process.env.GM_EMAIL = '';
process.env.GM_USER_ID = '';

const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
fs.mkdirSync(DATA, { recursive: true });
const db = require('../db');
require('../server');

function ready() {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not listen')), 8000);
    const ping = () => {
      const req = http.get('http://127.0.0.1:' + PORT + '/healthz', res => {
        res.resume();
        clearTimeout(t);
        resolve();
      });
      req.on('error', () => setTimeout(ping, 40));
    };
    ping();
  });
}
const call = (method, p, token, body) => fetch('http://127.0.0.1:' + PORT + p, {
  method,
  headers: { 'content-type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const get = (p, token) => call('GET', p, token);
const post = (p, token, body) => call('POST', p, token, body);
const del = (p, token) => call('DELETE', p, token);

(async () => {
  await ready();
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

  // ---------- fixtures ----------
  const gm = await db.createGuest({ guestKey: 'acctsafegm12345678', name: 'GM' });
  process.env.GM_USER_ID = gm.id;
  const gmTok = await db.createSession(gm.id);
  const a = await db.createGuest({ guestKey: 'acctsafedel1234567', name: '阿甲' });
  await db.registerOrUpgrade(a, 'deluser1', 'pw1234');
  const aTok = await db.createSession(a.id);
  const b = await db.createGuest({ guestKey: 'acctsafeb123456789', name: '阿乙' });
  const bTok = await db.createSession(b.id);
  assert(db.isGM(gm), 'GM fixture is GM');
  assert(!db.isGM(a), 'registered fixture is not GM');

  // A finished game with A and B, so deletion must scrub A but keep the game.
  const pubA = db.pubIdOf(a.id);
  const pubB = db.pubIdOf(b.id);
  await db.saveGame({
    gid: 'acct-safe-1', room: 'AAAA', startedAt: 1000, endedAt: 2000, n: 5,
    winner: 'good', reason: '完成三個任務，好人勝利',
    players: [
      { id: pubA, name: '阿甲', role: 'merlin', side: 'good', winsWith: 'good', seat: 1 },
      { id: pubB, name: '阿乙', role: 'assassin', side: 'evil', winsWith: 'evil', seat: 2 },
    ],
    pids: [a.id, b.id], mvpPid: b.id,
    scores: { [pubA]: 10, [pubB]: 20 }, mvp: pubB, runnerUp: pubA,
    assassinTarget: pubA, highlights: [],
    review: { version: 1, cards: [{ type: 'lady', title: '1號 阿甲 獲得湖中仙女' }] },
  });
  await db.setPhoto(a.id, Buffer.from('fake-photo-bytes'));
  db.flush();
  const stA = await db.getStats(a.id);
  assert(stA.played === 1, 'A has 1 played game before deletion');
  assert((await db.getPhoto(a.id)) !== null, 'A has an uploaded avatar photo before deletion');

  // ---------- DELETE /api/account: auth + GM refusal ----------
  const anon = await del('/api/account');
  assert(anon.status === 401, 'no token gets 401 from DELETE /api/account');
  const gmDel = await del('/api/account', gmTok);
  assert(gmDel.status === 403, 'GM delete is refused with 403');
  assert(gmDel.body.error && gmDel.body.error.includes('GM'), 'GM refusal says GM');
  assert(await db.getUser(gm.id), 'GM account still exists after refused delete');

  // ---------- reports + blocks (before A is deleted) ----------
  const rep = await post('/api/reports', aTok, { target: pubB, reason: 'abuse', note: '鬧人', room: '' });
  assert(rep.status === 200 && rep.body.ok, 'A can report B');
  assert(rep.body.report && rep.body.report.targetName === '阿乙', 'report stores the target name snapshot');
  assert(rep.body.report && rep.body.report.reasonLabel === '辱罵／騷擾', 'report reason label is shown');
  const dup = await post('/api/reports', aTok, { target: pubB, reason: 'cheat', room: '' });
  assert(dup.status === 400 && dup.body.error === '你今日已經舉報過呢位玩家', 'same reporter + target within 24h is blocked');
  const selfRep = await post('/api/reports', aTok, { target: pubA, reason: 'abuse', room: '' });
  assert(selfRep.status === 400 && selfRep.body.error === '唔可以舉報自己', 'cannot report yourself');
  const badReason = await post('/api/reports', aTok, { target: pubB, reason: 'spam', room: '' });
  assert(badReason.status === 400, 'unknown report reason is rejected');
  const ghostRep = await post('/api/reports', aTok, { target: '0000000000', reason: 'abuse', room: '' });
  assert(ghostRep.status === 404, 'reporting an unknown player is 404');

  const blk = await post('/api/blocks', aTok, { target: pubB, room: '' });
  assert(blk.status === 200 && blk.body.ok, 'A can block B');
  const blkList = await get('/api/blocks', aTok);
  assert(blkList.status === 200 && blkList.body.blocked.length === 1 && blkList.body.blocked[0].pub === pubB, 'block list returns B');
  assert(blkList.body.blocked[0].name === '阿乙', 'block list carries the name snapshot for settings');
  const blkAgain = await post('/api/blocks', aTok, { target: pubB, room: '' });
  assert(blkAgain.status === 200, 'blocking twice is idempotent');
  assert((await get('/api/blocks', aTok)).body.blocked.length === 1, 'duplicate block stores one row');
  const selfBlk = await post('/api/blocks', aTok, { target: pubA, room: '' });
  assert(selfBlk.status === 400 && selfBlk.body.error === '唔可以封鎖自己', 'cannot block yourself');
  const unblk = await del('/api/blocks/' + pubB, aTok);
  assert(unblk.status === 200 && unblk.body.removed === true, 'unblock removes the row');
  assert((await get('/api/blocks', aTok)).body.blocked.length === 0, 'block list is empty after unblock');
  // Re-block so the delete-account cleanup below has something to remove.
  await post('/api/blocks', aTok, { target: pubB, room: '' });

  // ---------- GM reports view ----------
  const gmList = await get('/api/gm/reports', gmTok);
  assert(gmList.status === 200 && gmList.body.reports.length === 1, 'GM sees the one report');
  assert(gmList.body.reports[0].reporterName === '阿甲', 'GM list resolves the reporter name');
  assert(gmList.body.reports[0].status === 'open', 'report starts open');
  const nonGmList = await get('/api/gm/reports', bTok);
  assert(nonGmList.status === 403, 'non-GM gets 403 from GM reports');
  const badStatus = await post('/api/gm/reports/' + gmList.body.reports[0].id, gmTok, { status: 'ban' });
  assert(badStatus.status === 400, 'GM cannot set an unknown report status (no ban system)');
  const handled = await post('/api/gm/reports/' + gmList.body.reports[0].id, gmTok, { status: 'handled' });
  assert(handled.status === 200 && handled.body.report.status === 'handled', 'GM can mark a report handled');
  const nonGmMark = await post('/api/gm/reports/' + gmList.body.reports[0].id, bTok, { status: 'dismissed' });
  assert(nonGmMark.status === 403, 'non-GM cannot mark a report');

  // ---------- in-room guard: 409 while seated, 200 after leaving ----------
  const sock = io('http://127.0.0.1:' + PORT + '/', { transports: ['websocket'], forceNew: true });
  const emit = (ev, d) => new Promise(r => sock.emit(ev, d, r));
  await new Promise((res, rej) => sock.on('connect', async () => {
    const h = await emit('hello', { guestKey: 'acctsafedel1234567', name: '阿甲' });
    if (!h || h.error) rej(new Error(h && h.error || 'hello failed')); else res();
  }));
  const made = await emit('create', {});
  assert(made && made.room, 'socket fixture creates a room');
  const inRoom = await del('/api/account', aTok);
  assert(inRoom.status === 409, 'delete while in a room is refused with 409');
  assert(inRoom.body.error === '請先離開房間再刪除帳號', '409 explains to leave the room first');
  assert(await db.getUser(a.id), 'account still exists after refused in-room delete');
  const left = await emit('leave');
  assert(left && left.ok, 'socket fixture leaves the room');
  sock.disconnect();

  // ---------- delete A for real ----------
  const gone = await del('/api/account', aTok);
  assert(gone.status === 200 && gone.body.ok, 'registered user can delete their own account');
  assert((await db.getUser(a.id)) === null, 'deleted user row is gone from the db');
  assert((await db.getUserByToken(aTok)) === null, 'deleted user sessions are gone');
  assert((await get('/api/me', aTok)).status === 401, 'old token gets 401 after deletion');
  assert((await db.getPhoto(a.id)) === null, 'uploaded avatar photo is deleted with the account');
  const stAfter = await db.getStats(a.id);
  assert(stAfter.played === 0 && stAfter.won === 0, 'deleted user stats are gone');
  assert((await db.listHistory(a.id)).length === 0, 'deleted user personal history is gone');
  assert((await db.getBlocks(a.id)).length === 0, 'deleted user blocks are gone');
  assert((await db.listReports()).length === 0, 'reports filed BY the deleted account are gone');
  const bStill = await db.getUser(b.id);
  assert(bStill && bStill.name === '阿乙', 'deleting A does not touch B');
  assert((await get('/api/me', bTok)).status === 200, 'B can still use the app after A deletes');

  // The finished game survives, scrubbed of A.
  const g = await db.getGame('acct-safe-1');
  assert(g && g.winner === 'good', 'finished game keeps its winner after a player deletes');
  assert(!(g.pids || []).includes(a.id) && (g.pids || []).includes(b.id), 'deleted pid leaves pids, other pid stays');
  assert(!(g.players || []).some(p => p.name === '阿甲'), 'deleted player name leaves the players list');
  assert((g.players || []).some(p => p.name === '阿乙'), 'other player stays in the game record');
  assert(g.mvp === pubB, 'MVP (B) is kept');
  assert(g.runnerUp === null, 'runner-up pointing at the deleted player is cleared');
  assert(g.assassinTarget === null, 'assassin target pointing at the deleted player is cleared');
  assert(!(g.scores || {})[pubA] && (g.scores || {})[pubB] === 20, 'deleted player score entry is removed, other score stays');
  assert(JSON.stringify(g.review || {}).indexOf('阿甲') === -1, 'review no longer names the deleted player');

  // ---------- guest delete ----------
  const guest = await db.createGuest({ guestKey: 'acctsafeguest12345', name: '訪客' });
  const guestTok = await db.createSession(guest.id);
  const gDel = await del('/api/account', guestTok);
  assert(gDel.status === 200, 'guest can delete (clear) their own guest account');
  assert((await db.getUser(guest.id)) === null, 'guest row is gone after delete');
  assert((await get('/api/me', guestTok)).status === 401, 'guest token is dead after delete');

  // ---------- source assertions: server endpoints ----------
  assert(serverSrc.includes("app.delete('/api/account'"), 'server has DELETE /api/account');
  assert(serverSrc.includes("app.post('/api/reports'"), 'server has POST /api/reports');
  assert(serverSrc.includes("app.get('/api/gm/reports'"), 'server has GM reports list');
  assert(serverSrc.includes("app.post('/api/gm/reports/:id'"), 'server has GM report status update');
  assert(serverSrc.includes("app.post('/api/blocks'"), 'server has POST /api/blocks');
  assert(serverSrc.includes("app.delete('/api/blocks/:pub'"), 'server has DELETE /api/blocks/:pub');
  assert(serverSrc.includes('GM 帳號不能刪除'), 'server refuses GM deletion');

  // ---------- source assertions: client ----------
  assert(indexSrc.includes('app.js?v=145'), 'index pins app.js v145');
  assert(appSrc.includes('data-a="delaccount"'), 'settings lists a 刪除帳號 row');
  assert(appSrc.includes('刪除帳號'), 'settings delete row is labelled');
  assert(appSrc.includes('data-a="guestclear"'), 'settings lists 清除本地訪客資料 for guests');
  assert(appSrc.includes('data-a="blocked"'), 'settings lists 已封鎖玩家');
  assert(appSrc.includes('function openDeleteAccount()'), 'delete-account flow exists');
  assert(appSrc.includes('確認刪除帳號？'), 'delete flow has a second in-app confirm (no native confirm)');
  assert(appSrc.includes('function openGuestClear()'), 'guest clear flow exists');
  assert(appSrc.includes('function openReportSheet('), 'report sheet exists');
  assert(appSrc.includes('辱罵／騷擾'), 'report reasons include 辱罵／騷擾');
  assert(appSrc.includes('data-x="report"'), 'player card has a 舉報 button');
  assert(appSrc.includes('data-x="block"'), 'player card has a 封鎖 button');
  assert(appSrc.includes('blockedSet.has(s.id)'), 'blocked player bubbles are hidden');
  assert(appSrc.includes('blockedSet.has(l.id)'), 'blocked player say-lines are hidden');
  assert(appSrc.includes('blockedSet.has(id)'), 'blocked player emotes are hidden');
  assert(appSrc.includes("async function loadBlocks()"), 'block list loads from the server at session start');
  assert(appSrc.includes("case 'gmreports': return go('gmreports');"), 'GM reports row opens the reports view');
  assert(appSrc.includes("|| v === 'gmreports'"), 'gmreports is a browsing view (no kick back to the room)');
  assert(appSrc.includes("gmreports: '舉報記錄'"), 'gmreports has a page title');
  assert(appSrc.includes('async function loadGmReports()'), 'GM reports full-page view exists');
  assert(appSrc.includes('data-a="gmreport"'), 'GM reports have handled / dismissed buttons');
  assert(appSrc.includes('function wipeLocalAndFreshGuest()'), 'delete wipes local session and starts a fresh guest');

  console.log('account-safety tests passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
