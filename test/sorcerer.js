// 術士 board: pair substitution, visibility, and 魔法牌 resolution.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { io } = require('socket.io-client');
const {
  PRESETS, presetRoles, knowledge, normalizeQuestPlay, resolveQuest, canPlayFail, ROLE_SIDE,
} = require('../rules');

const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

for (const n of [5, 6, 7, 8, 9, 10, 11, 12]) {
  const deal = presetRoles(n);
  assert(same(deal.good, PRESETS[n].good) && same(deal.evil, PRESETS[n].evil) && deal.overflow === false && deal.sorcererFit == null, n + ' 標準版 preset is unchanged');
}
const lanceOff = presetRoles(12, { lancelot: false });
assert(same(lanceOff.good, ['merlin', 'percival', 'servant', 'servant', 'servant', 'servant', 'servant']) && same(lanceOff.evil, ['mordred', 'morgana', 'assassin', 'minion', 'oberon']), '12 標準版 without Lancelot is unchanged');

const WANT = {
  5: [['merlin', 'percival', 'sorcerer_good'], ['morgana', 'sorcerer_evil'], true],
  6: [['merlin', 'percival', 'sorcerer_good', 'servant'], ['morgana', 'sorcerer_evil'], true],
  7: [['merlin', 'percival', 'sorcerer_good', 'servant'], ['morgana', 'assassin', 'sorcerer_evil'], false],
  8: [['merlin', 'percival', 'sorcerer_good', 'servant', 'servant'], ['morgana', 'assassin', 'sorcerer_evil'], false],
  9: [['merlin', 'percival', 'sorcerer_good', 'servant', 'servant', 'servant'], ['morgana', 'assassin', 'sorcerer_evil'], false],
  10: [['merlin', 'percival', 'sorcerer_good', 'servant', 'servant', 'servant'], ['mordred', 'morgana', 'oberon', 'sorcerer_evil'], true],
  11: [['merlin', 'percival', 'lancelot_good', 'sorcerer_good', 'servant', 'servant', 'servant'], ['mordred', 'morgana', 'lancelot_evil', 'sorcerer_evil'], true],
  12: [['merlin', 'percival', 'lancelot_good', 'sorcerer_good', 'servant', 'servant', 'servant'], ['mordred', 'morgana', 'lancelot_evil', 'oberon', 'sorcerer_evil'], true],
};
for (const n of Object.keys(WANT).map(Number)) {
  const deal = presetRoles(n, { board: 'sorcerer' });
  const [g, e, knife] = WANT[n];
  assert(!deal.overflow && deal.sorcererFit === 'ok', n + ' 術士 seats the pair');
  assert(same(deal.good, g), n + ' good ' + deal.good.join(','));
  assert(same(deal.evil, e), n + ' evil ' + deal.evil.join(','));
  assert(!!deal.morganaAssassin === knife, n + ' morgana assassin duty ' + deal.morganaAssassin);
  assert(deal.good.filter(r => r === 'sorcerer_good').length === 1 && deal.evil.filter(r => r === 'sorcerer_evil').length === 1, n + ' is exactly one pair');
  assert(deal.good.length + deal.evil.length === n, n + ' still deals ' + n);
}
const off = presetRoles(11, { board: 'sorcerer', lancelot: false });
assert(same(off.good, ['merlin', 'percival', 'sorcerer_good', 'servant', 'servant', 'servant', 'servant']) && same(off.evil, ['mordred', 'morgana', 'assassin', 'sorcerer_evil']) && off.morganaAssassin === false, '11 術士 with Lancelot off keeps the assassin and replaces the minion');
const blocked = presetRoles(7, { board: 'sorcerer', advanced: true, percival: true, morgana: false, mordred: true, lancelot: true, oberon: false });
assert(blocked.overflow === true && blocked.sorcererFit === 'unseated' && !blocked.good.includes('sorcerer_good') && !blocked.evil.includes('sorcerer_evil'), 'illegal 術士 combination is refused and does not drop the pair silently');

function seat(id, role) { return { id, pid: 'p' + id, role }; }
const seats = ['merlin', 'percival', 'sorcerer_good', 'servant', 'morgana', 'assassin', 'mordred', 'oberon', 'sorcerer_evil', 'minion'].map((role, i) => seat('s' + i, role));
const byRole = (role) => seats.find(s => s.role === role);
const ids = (list) => list.map(k => k.id).sort();
const seen = (role) => ids(knowledge(seats, byRole(role), false));
assert(seen('sorcerer_good').length === 0, '好人術士 has no extra information');
assert(same(seen('sorcerer_evil'), ids([byRole('morgana'), byRole('assassin'), byRole('mordred'), byRole('minion')])), '壞人術士 sees evil except 奧伯倫');
assert(!seen('merlin').includes(byRole('sorcerer_evil').id) && !seen('merlin').includes(byRole('mordred').id), '梅林 cannot see 壞人術士 or 莫德雷德');
assert(seen('merlin').includes(byRole('morgana').id) && seen('merlin').includes(byRole('assassin').id) && seen('merlin').includes(byRole('oberon').id) && seen('merlin').includes(byRole('minion').id), '梅林 still sees the other evil roles');
assert(seen('morgana').includes(byRole('sorcerer_evil').id) && !seen('morgana').includes(byRole('oberon').id), 'other evil see 壞人術士 and still miss 奧伯倫');
assert(seen('oberon').length === 0, '奧伯倫 still sees nobody');
assert(!seen('percival').includes(byRole('sorcerer_good').id) && !seen('percival').includes(byRole('sorcerer_evil').id), '派西維爾 does not see either 術士');
assert(canPlayFail('merlin', false) === false && canPlayFail('assassin', false) === true && canPlayFail('lancelot_good', false) === true, '標準版 fail rights are unchanged');
assert(canPlayFail('sorcerer_good', false) === false && canPlayFail('sorcerer_evil', false) === false, 'neither 術士 can play fail');

assert(normalizeQuestPlay('sorcerer_good', false, { success: false }).error, '好人術士 fail is rejected');
assert(normalizeQuestPlay('sorcerer_evil', false, { card: 'fail' }).error, '壞人術士 fail is rejected');
assert(normalizeQuestPlay('sorcerer_good', false, { card: 'magic' }).card === 'magic', '好人術士 may play magic');
assert(normalizeQuestPlay('sorcerer_evil', false, { success: true }).card === 'success', '壞人術士 may play success');
assert(normalizeQuestPlay('morgana', false, { card: 'magic' }).error, 'non-sorcerer magic is rejected');
assert(normalizeQuestPlay('servant', false, { success: false }).error === '你只能出「成功」', 'good fail is rejected and not counted as success');
assert(normalizeQuestPlay('assassin', false, { success: false }).card === 'fail', 'evil fail still counts');

const plain = resolveQuest([true, true, false], 5, 0);
assert(plain.success === false && plain.fails === 1 && plain.magic === 0 && plain.magicFlip === false, 'no magic keeps the old fail rule');
const even = resolveQuest(['success', 'fail', 'magic', 'magic'], 5, 0);
assert(even.baseSuccess === false && even.success === false && even.magicFlip === false, 'even magic does not flip');
const odd = resolveQuest(['success', 'magic'], 5, 0);
assert(odd.baseSuccess === true && odd.success === false && odd.magic === 1 && odd.magicFlip === true, 'one magic flips a success');
const guard = resolveQuest(['success', 'success', 'success', 'success', 'fail', 'magic'], 7, 3);
assert(guard.fails === 1 && guard.baseSuccess === true && guard.success === false, 'protection round: 4 success + 1 fail + 1 magic flips to fail');
const guardFail = resolveQuest(['fail', 'fail', 'success', 'magic'], 8, 3);
assert(guardFail.baseSuccess === false && guardFail.success === true, 'protection round with two fails flips to success on odd magic');

const app = fs.readFileSync(path.join(__dirname, '../public/app.js'), 'utf8');
const rulesPage = app.slice(app.indexOf("case 'sorcerer'"), app.indexOf('let rulesSnapLock'));
assert(rulesPage.includes('標準版') && rulesPage.includes('魔法') && rulesPage.includes('單數'), 'rules page explains the board and magic');
assert(!rulesPage.includes('梅林看不到') && !rulesPage.includes('术士'), 'public 術士 rules do not leak Merlin blindness or simplified characters');
assert(app.includes('好人陣營') && app.includes("sorcerer_good") && app.includes("sorcerer_evil"), 'both sorcerer cards are on the role list');
assert(/const ROLE_ORDER = \[[^\]]*unfaithful[^\]]*\]/.test(app) && !/const ROLE_ORDER = \[[^\]]*sorcerer/.test(app), 'ROLE_ORDER already has 不忠僕從 and does not list 術士 twice');
assert(app.includes("const ROSTER = ROLE_ORDER.concat(['sorcerer_good', 'sorcerer_evil'])"), 'stats roster adds the pair after the existing roles');
assert(app.includes("const SKIN_ROLES = ROLE_ORDER.concat(['lancelot_good', 'lancelot_evil', 'sorcerer_good', 'sorcerer_evil', 'pastor', 'troublemaker', 'liar'])"), '角色皮膚 adds both 蘭斯洛特 ahead of the 術士 pair, then 牧師、搗蛋鬼、騙子');
assert(app.includes("if (k === 'sorcerer_good') return '好人術士'") && app.includes("if (k === 'sorcerer_evil') return '壞人術士'"), 'the pair is named 好人術士 and 壞人術士');
const statsFn = app.slice(app.indexOf('async function loadStats'), app.indexOf('function skinsHtml'));
const skinsFn = app.slice(app.indexOf('function skinsHtml'), app.indexOf('function equipSkin'));
assert(statsFn.includes('ROSTER.map') && statsFn.includes('pairName(k)') && statsFn.includes("k === 'unfaithful' ? 'evil'"), '數據統計 lists both 術士 and still counts 不忠僕從 with the evil stake');
assert(skinsFn.includes('SKIN_ROLES.map') && skinsFn.includes('pairName(k)'), '角色皮膚 lists both 術士');
assert(app.includes("{ id: 'classic', n: '經典', need: 0 },\n  { id: 'classic2', n: '經典2', need: 0 },"), '經典2 sits next to 經典 and costs 0');
const sides = app.slice(app.indexOf("case 'sides'"), app.indexOf("case 'knows'"));
assert(sides.includes('ROSTER.map') && !sides.includes('sorcerer_good\', \'sorcerer_evil'), 'rules camp grid uses that roster once');

const PORT = 36100 + (process.pid % 700);
const URL = 'http://127.0.0.1:' + PORT;
const DATA = '/tmp/av-sorc-' + process.pid;
const root = path.join(__dirname, '..');

function mk(i) {
  const s = io(URL, { transports: ['websocket'], forceNew: true });
  const c = { s, st: null, pid: 'sc' + i + Math.random().toString(36).slice(2, 8) };
  c.emit = (e, d) => new Promise(r => s.emit(e, d, r));
  c.act = (t, d) => c.emit('act', { type: t, data: d });
  s.on('state', st => { c.st = st; });
  c.ready = new Promise(r => s.on('connect', async () => { await c.emit('hello', { pid: c.pid, name: 'S' + i, avatar: ['fox', 'panda', 'bunny', 'cat', 'duck'][i] }); r(); }));
  return c;
}
async function until(fn, ms = 8000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (fn()) return; await sleep(30); }
  throw new Error('timeout');
}

(async () => {
  const statDir = '/tmp/av-sorc-stats-' + process.pid;
  fs.rmSync(statDir, { recursive: true, force: true });
  fs.mkdirSync(statDir, { recursive: true });
  process.env.DATA_DIR = statDir;
  process.env.DATABASE_URL = '';
  delete require.cache[require.resolve('../db')];
  const db = require('../db');
  await db.init();
  const user = await db.createGuest({ guestKey: 'sorc-stats-' + process.pid, name: '術士統計' });
  const base = { room: 'STAT', n: 5, reason: 'tasks', startedAt: Date.now() - 1000, endedAt: Date.now() };
  const seat = (role, side) => [{ id: user.id, name: user.name, role, side, winsWith: side, seat: 1 }];
  await db.saveGame({ ...base, gid: 'sg-win', winner: 'good', mvpPid: null, pids: [user.id], players: seat('sorcerer_good', 'good') });
  await db.saveGame({ ...base, gid: 'se-win', winner: 'evil', mvpPid: null, pids: [user.id], players: seat('sorcerer_evil', 'evil') });
  await db.saveGame({ ...base, gid: 'sg-loss', winner: 'evil', mvpPid: null, pids: [user.id], players: seat('sorcerer_good', 'good') });
  await db.saveGame({ ...base, gid: 'sg-abort', winner: 'none', mvpPid: null, pids: [user.id], players: seat('sorcerer_good', 'good') });
  const st = await db.getStats(user.id);
  assert(st.played === 3 && st.won === 2, 'completed 術士 games count and an aborted game does not (' + st.played + '/' + st.won + ')');
  assert(st.roles.sorcerer_good.played === 2 && st.roles.sorcerer_good.won === 1, '好人術士 keeps its own games and wins');
  assert(st.roles.sorcerer_evil.played === 1 && st.roles.sorcerer_evil.won === 1, '壞人術士 keeps its own games and wins');
  assert(!st.roles.sorcerer && !st.roles.servant, 'counts are not copied onto another role or a combined bucket');
  delete process.env.DATA_DIR;

  fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(DATA, { recursive: true });
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0', KEEPALIVE: '0',
      FORCE_LEADER: '0', FORCE_LEADER_TEST: '1', FORCE_DEAL: 'merlin,percival,sorcerer_good,morgana,sorcerer_evil',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const stop = () => { try { srv.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', stop);
  try {
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('server did not start')), 8000);
      srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
    });
    const cs = [0, 1, 2, 3, 4].map(mk);
    await Promise.all(cs.map(c => c.ready));
    const { room } = await cs[0].emit('create');
    assert((await cs[0].act('capacity', { n: 5 })).ok, 'host sets 5 seats');
    assert((await cs[0].act('settings', { board: 'sorcerer' })).ok, 'host selects 術士');
    await until(() => cs[0].st && cs[0].st.settings && cs[0].st.settings.board === 'sorcerer' && cs[0].st.capacity === 5);
    assert(cs[0].st.preset.good.includes('sorcerer_good') && cs[0].st.preset.morganaAssassin === true, '5-player lobby shows the pair and 莫甘娜負責刺殺');
    assert(cs[0].st.settings.lady === false && 'lancelot' in cs[0].st.settings && 'excalibur' in cs[0].st.settings, 'lady, lancelot and excalibur settings are still present');
    for (let i = 1; i < 5; i++) {
      await cs[i].emit('join', { code: room });
      assert((await cs[i].act('sit', { seat: i + 1 })).ok, 'seat ' + (i + 1));
    }
    await until(() => cs[0].st.seated === 5);
    assert((await cs[0].act('start')).ok, 'game starts');
    await until(() => cs.every(c => c.st && c.st.game && c.st.game.me && c.st.game.me.role));
    const who = (role) => cs.find(c => c.st.game.me.role === role);
    const merlin = who('merlin'), good = who('sorcerer_good'), evil = who('sorcerer_evil'), morgana = who('morgana');
    assert(merlin && good && evil && morgana, 'forced deal seated both sorcerers');
    const knowIds = (c) => (c.st.game.me.knows || []).map(k => k.id).sort();
    assert(same(knowIds(merlin), [morgana.st.meId]), 'live 梅林 sees only 莫甘娜');
    assert(knowIds(good).length === 0 && good.st.game.me.canMagic === true && good.st.game.me.canFail === false, 'live 好人術士 is blind and can play magic');
    assert(same(knowIds(evil), [morgana.st.meId]) && evil.st.game.me.canMagic === true && evil.st.game.me.canFail === false, 'live 壞人術士 sees 莫甘娜 and cannot fail');
    assert(knowIds(morgana).includes(evil.st.meId) && !String(JSON.stringify(cs[0].st.game.seats)).includes('sorcerer'), 'teammates see the evil sorcerer and public seats do not name the role');
    assert((await merlin.act('propose', { team: [good.st.meId, evil.st.meId] })).ok, 'merlin proposes the pair');
    await until(() => cs[0].st.game.phase === 'vote');
    for (const c of cs) assert((await c.act('vote', { approve: true })).ok, 'vote yes');
    await until(() => cs[0].st.game.phase === 'quest');
    const illegal = await evil.act('quest', { success: false });
    assert(illegal && /術士不能出失敗/.test(illegal.error || ''), 'server rejects evil sorcerer fail during the quest (' + (illegal && illegal.error) + ')');
    const illegalGood = await good.act('quest', { card: 'fail' });
    assert(illegalGood && /術士不能出失敗/.test(illegalGood.error || ''), 'server rejects good sorcerer fail during the quest');
    const foreign = await morgana.act('quest', { card: 'magic' });
    assert(foreign && foreign.error, 'server rejects magic from 莫甘娜');
    assert((await good.act('quest', { card: 'success', success: true })).ok, 'good sorcerer plays success');
    assert((await evil.act('quest', { card: 'magic' })).ok, 'evil sorcerer plays magic');
    await until(() => cs[0].st.game.quests && cs[0].st.game.quests[0]);
    const q = cs[0].st.game.quests[0];
    const ev = cs[0].st.lastEvent;
    assert(q.fails === 0 && q.magic === 1 && q.baseSuccess === true && q.success === false && q.magicFlip === true, 'odd magic flips the mission to fail');
    assert(ev && ev.type === 'quest' && ev.magic === 1 && ev.success === false && !ev.votes && !ev.cards, 'public result has the magic count and not the ballots');
    const blob = JSON.stringify(cs.map(c => c.st));
    assert(!blob.includes(good.st.meId + '":"magic') && !blob.includes('"magic":"' + evil.st.meId), 'no public field ties a player to the magic card');
    cs.forEach(c => c.s.close());
    console.log('SORCERER TESTS PASSED');
    process.exit(0);
  } finally {
    stop();
  }
})().catch(e => { console.error('FAILED', e); process.exit(1); });
