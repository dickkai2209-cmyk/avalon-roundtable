// GM-only all-rooms game history: listAllHistory returns every completed game
// regardless of who played, and GET /api/gm/history enforces the GM gate.
const fs = require('fs');
const path = require('path');
const http = require('http');

const PORT = 3498;
const DATA = '/tmp/gm-history-' + Date.now();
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
const get = (p, token) => fetch('http://127.0.0.1:' + PORT + p, {
  headers: token ? { Authorization: 'Bearer ' + token } : {},
}).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));

(async () => {
  await ready();
  const gm = await db.createGuest({ guestKey: 'gmhistkey123456789', name: 'GM' });
  const other = await db.createGuest({ guestKey: 'gmhistother123456', name: '阿甲' });
  const bystander = await db.createGuest({ guestKey: 'gmhistbystand12345', name: '阿乙' });
  // isGM reads GM_USER_ID on every call, so setting it now is enough.
  process.env.GM_USER_ID = gm.id;
  const gmTok = await db.createSession(gm.id);
  const otherTok = await db.createSession(other.id);

  const players1 = [
    { id: 'a', name: '阿甲', role: 'merlin', side: 'good', seat: 1 },
    { id: 'b', name: '阿乙', role: 'percival', side: 'good', seat: 2 },
    { id: 'c', name: '阿丙', role: 'servant', side: 'good', seat: 3 },
    { id: 'd', name: '阿丁', role: 'assassin', side: 'evil', seat: 4 },
    { id: 'e', name: '阿戊', role: 'morgana', side: 'evil', seat: 5 },
  ];
  await db.saveGame({
    gid: 'gm-hist-1', room: 'AAAA', startedAt: 1000, endedAt: 2000, n: 5,
    winner: 'good', reason: '完成三個任務，好人勝利',
    players: players1, pids: [other.id, gm.id], mvpPid: other.id,
    scores: {}, mvp: 'a', runnerUp: null, highlights: [],
  });
  await db.saveGame({
    gid: 'gm-hist-2', room: 'BBBB', startedAt: 3000, endedAt: 4000, n: 5,
    winner: 'evil', reason: '刺中梅林，壞人逆轉勝利',
    players: players1.map(p => ({ ...p, name: p.name + '2' })),
    pids: [bystander.id, gm.id], mvpPid: bystander.id,
    scores: {}, mvp: 'd', runnerUp: null, highlights: [],
  });
  db.flush();

  const all = await db.listAllHistory(100);
  assert(all.length === 2, 'listAllHistory returns both games');
  assert(all[0].gid === 'gm-hist-2' && all[1].gid === 'gm-hist-1', 'listAllHistory is newest first');
  assert(all[0].room === 'BBBB' && all[0].winner === 'evil', 'newest game keeps room and winner');
  assert(all[0].players.length === 5 && all[0].players[0].role === 'merlin', 'players keep name and role');

  const limited = await db.listAllHistory(1);
  assert(limited.length === 1 && limited[0].gid === 'gm-hist-2', 'listAllHistory honours the limit');

  const mine = await db.listHistory(other.id);
  assert(mine.length === 1 && mine[0].gid === 'gm-hist-1', 'personal listHistory still only returns games the user played');

  const res = await get('/api/gm/history', gmTok);
  assert(res.status === 200, 'GM can call /api/gm/history');
  assert(Array.isArray(res.body) && res.body.length === 2, 'GM endpoint returns both games');
  assert(res.body.every(g => !('pids' in g)), 'GM endpoint strips internal pids');
  assert(res.body[0].players.some(p => p.name === '阿甲2' && p.role === 'merlin'), 'GM endpoint keeps player names and roles');
  assert(res.body[0].mvp === 'd' && res.body[0].room === 'BBBB', 'GM endpoint keeps MVP and room code');

  const denied = await get('/api/gm/history', otherTok);
  assert(denied.status === 403, 'non-GM gets 403 from /api/gm/history');
  assert(denied.body.error === '只有 GM 可以查看全部遊戲歷史', 'non-GM gets the GM-only error message');

  const anon = await get('/api/gm/history');
  assert(anon.status === 401, 'no token gets 401 from /api/gm/history');

  // Back button: any view with viewArg.from returns there (room sub-pages
  // go back to the room, not home); 'go' carries from:'room' when the
  // current view is the room, and preserves it across sub-pages.
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert(appSrc.includes("$('#backBtn').onclick = () => go(viewArg && viewArg.from ? viewArg.from : 'home');"), 'back button honours viewArg.from for any view');
  assert(appSrc.includes("const from = view === 'room' ? 'room' : (viewArg && viewArg.from === 'room' ? 'room' : null);"), 'go preserves the room as the back target');

  // Frontend: GM history is a full page (like the personal history list),
  // not a modal. Rows open the shared game-detail page, and back returns
  // to the GM list.
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert(appSrc.includes('async function loadGmHistory()'), 'loadGmHistory full-page view exists');
  assert(!appSrc.includes('function openGmHistory()'), 'old openGmHistory modal is gone');
  assert(appSrc.includes("v === 'gmhistory'"), 'gmhistory is a browsing view (no kick back to room)');
  assert(appSrc.includes("gmhistory: '全部遊戲歷史'"), 'gmhistory has a page title');
  assert(appSrc.includes("case 'gmhistory': return go('gmhistory');"), 'settings GM item opens the full page');
  assert(appSrc.includes("from: (view === 'gmhistory' || view === 'history') ? view : 'history'"), 'detail back target preserves gmhistory');

  console.log('gm-history tests passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
