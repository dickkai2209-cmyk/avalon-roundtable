// Account backup / restore （恢復或備份數據）:
//  - export shape: every expected field present, no sensitive field
//  - import validation: bad JSON shape, unknown pet, negative coins,
//    GM-flag / password / token injection all rejected
//  - round-trip: export then import restores the same data
//  - HTTP: export/import endpoints need a login, preview writes
//    nothing, apply restores, game history is untouched, a file can
//    only ever change the importer's own account.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ok = (c, m) => { assert.ok(c, m); console.log('ok -', m); };

const backup = require('../backup');
const companions = require('../companions');

// ---------- pure unit tests ----------
const econ = companions.normalize(null);
econ.coins = 3456; econ.diamonds = 210;
econ.pets.owl = companions.blankPet('owl');
econ.pets.owl.level = 12; econ.pets.owl.intimacy = 55; econ.pets.owl.exp = 0;
econ.equipped = 'owl';
econ.items.feed = 3; econ.universal = 7;
econ.cloths.camelot = true; econ.frames.grail = true; econ.frame = 'grail';
econ.regBonus = true;
const user = { id: 'u1', name: '阿傑', avatar: 'fox', bg: '#f3d9a4', fx: 'spot', pendant: 'foxheart', skins: { merlin: 'casual' }, veto_cards: 5 };
const doc = backup.buildExport({ user, econ, vetoCards: 5, stats: { played: 22, won: 12, mvp: 3 }, gm: false });

ok(doc.app === 'avalon-roundtable' && doc.kind === 'account-backup' && doc.version === 1, 'export carries app/kind/version');
ok(doc.economy.coins === 3456 && doc.economy.diamonds === 210 && doc.economy.vetoCards === 5, 'export carries the stored balances');
ok(doc.economy.equipped === 'owl' && doc.economy.pets.owl.level === 12 && doc.economy.pets.owl.intimacy === 55, 'export carries pets and the equipped pet');
ok(JSON.stringify(Object.keys(doc.economy.pets.owl).sort()) === JSON.stringify(['exp', 'frame', 'hunger', 'intimacy', 'level', 'shards', 'stage']), 'a pet entry in the file stores only id-keyed stats, no display name');
ok(doc.profile.pendant === 'foxheart' && doc.profile.skins.merlin === 'casual', 'export carries profile cosmetics');
ok(doc.profile.name === '阿傑' && doc.profile.avatar === 'fox', 'export carries the display name and avatar');
ok(doc.stats.played === 22 && doc.stats.won === 12, 'export lists stats for reference only');
const blob = JSON.stringify(doc);
for (const secret of ['password_hash', 'token', 'google_sub', 'googleid', 'gm', 'isgm', 'admin', 'email', 'guest_key', 'pub_id']) {
  ok(!blob.includes('"' + secret + '"'), 'export never contains ' + secret);
}

// Round-trip: validate the exported file, merge it over a fresh economy.
const roundTrip = backup.validateImport(JSON.parse(JSON.stringify(doc)));
ok(roundTrip.ok, 'the exported file validates');
const merged = backup.mergeEconomy(companions.normalize(null), roundTrip.data.economy, false);
ok(merged.coins === 3456 && merged.diamonds === 210, 'round-trip restores coins and diamonds');
ok(merged.pets.owl.level === 12 && merged.pets.owl.intimacy === 55 && merged.equipped === 'owl', 'round-trip restores pets and the equipped pet');
ok(merged.items.feed === 3 && merged.universal === 7, 'round-trip restores backpack items');
ok(merged.cloths.camelot === true && merged.frames.grail === true && merged.frame === 'grail', 'round-trip restores owned cosmetics');
ok(merged.regBonus === false, 'round-trip does not carry the registration-bonus flag into an unregistered account');
const withBonus = companions.normalize(null); withBonus.regBonus = true; withBonus.coins = 4000;
const mergedBonus = backup.mergeEconomy(withBonus, { regBonus: false, coins: 100 }, false);
ok(mergedBonus.regBonus === true && mergedBonus.coins === 100, 'a restore never resets the registration bonus flag');
const curDaily = companions.normalize(null); curDaily.daily = { day: '2026-12-11', pets: 3, potions: 5, doubles: 3, claimed: true };
const mergedDaily = backup.mergeEconomy(curDaily, { coins: 100 }, false);
ok(mergedDaily.daily.claimed === true && mergedDaily.daily.pets === 3, 'a restore keeps the current daily counters');
const summary = backup.summarize({ name: '阿傑', avatar: 'fox', pendant: 'foxheart', econ: merged, vetoCards: 5, gm: false, stats: { played: 22, won: 12, mvp: 3 } });
ok(summary.coins === 3456 && summary.pets.length === 2 && summary.equipped.name === '預言貓頭鷹', 'the preview summary shows exactly what would be restored');

// Validation rejections.
function expectBad(d, label) {
  const r = backup.validateImport(d);
  ok(!r.ok && typeof r.error === 'string' && r.error.length > 0, 'rejected: ' + label + ' (' + (r.error || 'no reason') + ')');
}
expectBad(null, 'not an object');
expectBad('not json', 'a plain string');
expectBad({ kind: 'other', version: 1 }, 'wrong kind');
expectBad({ kind: 'account-backup', version: 99 }, 'future version');
expectBad({ kind: 'account-backup', version: 0 }, 'old version');
expectBad({ kind: 'account-backup', version: 1 }, 'empty backup');
expectBad({ kind: 'account-backup', version: 1, economy: { coins: -5 } }, 'negative coins');
expectBad({ kind: 'account-backup', version: 1, economy: { coins: 1.5 } }, 'fractional coins');
expectBad({ kind: 'account-backup', version: 1, economy: { coins: 'lots' } }, 'non-numeric coins');
expectBad({ kind: 'account-backup', version: 1, economy: { diamonds: -1 } }, 'negative diamonds');
expectBad({ kind: 'account-backup', version: 1, economy: { vetoCards: 31 } }, 'veto cards over the cap of 30');
expectBad({ kind: 'account-backup', version: 1, economy: { pets: { nope: { level: 1 } } } }, 'unknown pet id');
expectBad({ kind: 'account-backup', version: 1, economy: { pets: { shiba: { level: 41, exp: 0, hunger: 100, intimacy: 0, shards: 0 } } } }, 'pet level over 40');
expectBad({ kind: 'account-backup', version: 1, economy: { pets: { shiba: { level: 1, exp: 0, hunger: 100, intimacy: 101, shards: 0 } } } }, 'intimacy over 100');
expectBad({ kind: 'account-backup', version: 1, economy: { pets: { shiba: { level: 1, exp: 0, hunger: 100, intimacy: 0, stage: 'awaken', shards: 0 } } } }, 'awaken stage without Lv.40');
expectBad({ kind: 'account-backup', version: 1, economy: { pets: { shiba: { level: 25, exp: 0, hunger: 100, intimacy: 10, stage: 'growth', shards: 0 } } } }, 'growth stage without 60% intimacy');
expectBad({ kind: 'account-backup', version: 1, economy: { pets: { shiba: { level: 1, exp: 0, hunger: 100, intimacy: 0, shards: 0 } }, equipped: 'owl' } }, 'equipped pet not owned in the file');
expectBad({ kind: 'account-backup', version: 1, gm: true, economy: { coins: 100 } }, 'GM flag injection');
expectBad({ kind: 'account-backup', version: 1, economy: { coins: 100 }, password_hash: 'x' }, 'password hash injection');
expectBad({ kind: 'account-backup', version: 1, economy: { coins: 100 }, google_sub: '123' }, 'Google id injection');
expectBad({ kind: 'account-backup', version: 1, economy: { coins: 100 }, token: 'abc' }, 'token injection');
expectBad({ kind: 'account-backup', version: 1, economy: { coins: 100 }, email: 'a@b.c' }, 'email injection');
expectBad({ kind: 'account-backup', version: 1, economy: { coins: 100, items: { feed: -2 } } }, 'negative item count');
expectBad({ kind: 'account-backup', version: 1, economy: { coins: 100, items: { unknown_item: 1 } } }, 'unknown item id');
expectBad({ kind: 'account-backup', version: 1, profile: { name: 'x'.repeat(100) } }, 'over-long display name');

// Unknown fields are stripped, not written.
const stripped = backup.validateImport({ kind: 'account-backup', version: 1, economy: { coins: 100, somethingWeird: 1, pets: { shiba: { level: 1, exp: 0, hunger: 100, intimacy: 0, stage: 'young', shards: 0, extra: 1 } } }, profile: { name: '阿傑', weird: 1 } });
ok(stripped.ok && stripped.data.economy.somethingWeird === undefined && stripped.data.economy.pets.shiba.extra === undefined && stripped.data.profile.weird === undefined, 'unknown fields are stripped, not written');

console.log('backup unit tests passed');

// ---------- HTTP end-to-end (in-process server, isolated DATA_DIR) ----------
const PORT = 3501;
const URL = 'http://127.0.0.1:' + PORT;
const DATA = path.join('/tmp', 'av-backup-' + Date.now());
fs.mkdirSync(DATA, { recursive: true });
process.env.DATA_DIR = DATA;
process.env.DATABASE_URL = '';
process.env.PORT = String(PORT);
process.env.KEEPALIVE = '0';
process.env.PURGE_TEST_DATA = '0';
process.env.GM_EMAIL = '';
process.env.GM_USER_ID = '';

const db = require('../db');
require('../server');

function ready() {
  return new Promise((resolve, reject) => {
    const http = require('http');
    const t = setInterval(() => http.get(URL + '/healthz', r => {
      if (r.statusCode === 200) { clearInterval(t); resolve(); }
    }).on('error', () => {}), 200);
    setTimeout(() => reject(new Error('server did not start')), 10000);
  });
}
const get = (p, token) => fetch(URL + p, { headers: token ? { Authorization: 'Bearer ' + token } : {} })
  .then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const post = (p, token, body) => fetch(URL + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) })
  .then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));

(async () => {
  await ready();

  const u = await db.createGuest({ guestKey: 'backupkey123456789', name: '阿傑' });
  const tok = await db.createSession(u.id);
  // Give the account real state to back up: a leveled pet, items, cosmetics.
  const e0 = await db.getEconomy(u.id);
  e0.coins = 3456; e0.diamonds = 210; e0.regBonus = true;
  e0.pets.owl = companions.blankPet('owl'); e0.pets.owl.level = 12; e0.pets.owl.intimacy = 55; e0.pets.owl.exp = 0;
  e0.equipped = 'owl';
  e0.items.feed = 3; e0.universal = 7;
  e0.cloths.camelot = true; e0.frames.grail = true; e0.frame = 'grail';
  await db.saveEconomy(u.id, e0);

  // One finished game, so the history check can prove a restore never rewrites it.
  // (saveGame grants the MVP a veto card, so the veto count is set after it.)
  await db.saveGame({ gid: 'bk-g1', room: 'AAAA', startedAt: 1000, endedAt: 2000, n: 5, winner: 'good', reason: 'test', pids: [u.id], mvpPid: u.id, players: [1, 2, 3, 4, 5].map((s, i) => ({ id: i === 0 ? u.id : 'x' + i, name: 'P' + s, role: ['merlin', 'percival', 'servant', 'assassin', 'servant'][i], side: i === 3 ? 'evil' : 'good', seat: s })) });
  await db.setVetoCards(u.id, 5);

  const anon = await get('/api/account/export', null);
  ok(anon.status === 401, 'export needs a login');
  const anonImp = await post('/api/account/import', null, { doc });
  ok(anonImp.status === 401, 'import needs a login');

  const exp = await get('/api/account/export', tok);
  ok(exp.status === 200 && exp.body.kind === 'account-backup' && exp.body.version === 1, 'export returns the backup document');
  ok(exp.body.economy.coins === 3456 && exp.body.economy.vetoCards === 5, 'export carries the stored balances');
  ok(exp.body.economy.pets.owl.level === 12 && exp.body.economy.equipped === 'owl', 'export carries pets');
  ok(exp.body.stats.played === 1 && exp.body.stats.won === 1, 'export lists stats for reference');
  const expBlob = JSON.stringify(exp.body);
  ok(!expBlob.includes('password_hash') && !expBlob.includes('google_sub') && !expBlob.includes('"gm"'), 'export contains no credentials or GM flag');

  // Change the live state, then preview: nothing is written.
  const changed = await db.getEconomy(u.id);
  changed.coins = 10; changed.pets = {}; changed.equipped = null;
  await db.saveEconomy(u.id, changed);
  await db.setVetoCards(u.id, 0);
  const prev = await post('/api/account/import', tok, { doc: exp.body });
  ok(prev.status === 200 && prev.body.preview === true && !prev.body.applied, 'import without apply only previews');
  ok(prev.body.summary.coins === 3456 && prev.body.summary.pets.length === 2 && prev.body.summary.equipped.name === '預言貓頭鷹', 'preview summary shows what would be restored');
  const still = await db.getEconomy(u.id);
  ok(still.coins === 10 && (await db.getVetoCards(u.id)) === 0, 'a preview writes nothing');

  // Apply: the backed-up state comes back.
  const applied = await post('/api/account/import', tok, { doc: exp.body, apply: true });
  ok(applied.status === 200 && applied.body.applied === true, 'import with apply restores');
  const after = await db.getEconomy(u.id);
  ok(after.coins === 3456 && after.diamonds === 210, 'restored coins and diamonds match the backup');
  ok(after.pets.owl.level === 12 && after.pets.owl.intimacy === 55 && after.equipped === 'owl', 'restored pets match the backup');
  ok(after.items.feed === 3 && after.universal === 7, 'restored backpack matches the backup');
  ok(after.cloths.camelot === true && after.frame === 'grail', 'restored cosmetics match the backup');
  ok((await db.getVetoCards(u.id)) === 5, 'veto cards restored');
  ok(after.regBonus === true, 'registration bonus flag survives a restore');
  const histAfter = await db.listHistory(u.id);
  ok(histAfter.length === 1 && histAfter[0].gid === 'bk-g1', 'game history is untouched by a restore');
  const statsAfter = await db.getStats(u.id);
  ok(statsAfter.played === 1 && statsAfter.won === 1, 'stats are untouched by a restore');

  // Rejections over HTTP change nothing.
  const badCoins = await post('/api/account/import', tok, { doc: { kind: 'account-backup', version: 1, economy: { coins: -1 } }, apply: true });
  ok(badCoins.status === 400, 'server rejects negative coins');
  const badPet = await post('/api/account/import', tok, { doc: { kind: 'account-backup', version: 1, economy: { pets: { nope: { level: 1 } } } }, apply: true });
  ok(badPet.status === 400, 'server rejects an unknown pet');
  const gmTry = await post('/api/account/import', tok, { doc: { kind: 'account-backup', version: 1, gm: true, economy: { coins: 100 } }, apply: true });
  ok(gmTry.status === 400, 'server rejects a GM flag injection');
  const afterBad = await db.getEconomy(u.id);
  ok(afterBad.coins === 3456, 'rejected imports change nothing');

  // A file can only ever change the importer's own account.
  const v = await db.createGuest({ guestKey: 'backupkeyB12345678', name: '阿乙' });
  const tokB = await db.createSession(v.id);
  const cross = await post('/api/account/import', tokB, { doc: exp.body, apply: true });
  ok(cross.status === 200 && cross.body.applied === true, 'another user can restore from a file');
  const bEcon = await db.getEconomy(v.id);
  ok(bEcon.coins === 3456 && bEcon.pets.owl.level === 12, 'the file restores into the importer account');
  ok(bEcon.regBonus === false, 'restoring a file does not grant the registration bonus');
  const aEcon = await db.getEconomy(u.id);
  ok(aEcon.coins === 3456 && aEcon.pets.owl.level === 12, 'the original account is untouched by the other import');

  // GM: the export stores the real stored balance (never infinity), and
  // importing a GM flag is rejected; the account stays GM by GM_USER_ID.
  process.env.GM_USER_ID = u.id;
  const gmExp = await get('/api/account/export', tok);
  ok(gmExp.status === 200 && Number.isFinite(gmExp.body.economy.coins) && gmExp.body.economy.coins === 3456, 'a GM export stores the real balance, not infinity');
  const gmImport = await post('/api/account/import', tok, { doc: { kind: 'account-backup', version: 1, gm: true, economy: { coins: 100 } }, apply: true });
  ok(gmImport.status === 400, 'a GM cannot be granted by a file');
  ok(db.isGM(u) === true, 'the account stays GM after the rejected import');

  // Frontend: settings has the entry and the backup page is reachable.
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  ok(appSrc.includes('data-a="backup"') && appSrc.includes('恢復或備份數據'), 'settings has the backup entry');
  ok(appSrc.includes("v === 'backup'") && appSrc.includes("backup: '恢復或備份數據'"), 'backup is a browsing view with a page title');
  ok(appSrc.includes('function backupHtml()') && appSrc.includes('function downloadBackup()') && appSrc.includes('function openBackupConfirm('), 'backup page, download and confirm flow exist');
  ok(appSrc.includes("case 'backup': return go('backup');"), 'settings backup row opens the backup page');

  console.log('backup http tests passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
