// Companion economy: levels, gacha, pity, evolution, settlement, and public payloads.
const assert = require('assert');
const companions = require('../companions');

const ok = (c, m) => { assert.ok(c, m); console.log('ok -', m); };

ok(companions.expToNext(1) === 100, 'level 1 needs 100 EXP');
ok(companions.expToNext(2) === 140, 'level 2 needs 140 EXP');
ok(companions.expToNext(12) === 100 + 11 * 40, 'level 12 uses 100+(level-1)*40');
ok(companions.expToNext(30) === null, 'level 30 does not ask for another level');

const owl = companions.blankPet('owl');
companions.grantExp(owl, 100);
ok(owl.level === 2 && owl.exp === 0, '100 EXP levels a new pet from 1 to 2');
companions.grantExp(owl, 139);
ok(owl.level === 2 && owl.exp === 139, 'one short of the next level stays put');
companions.grantExp(owl, 1);
ok(owl.level === 3 && owl.exp === 0, 'crossing the threshold levels up');

let cap = companions.blankPet('shiba');
cap.level = 30; cap.exp = 0;
companions.grantExp(cap, 5000);
ok(cap.level === 30, 'level stops at 30');

ok(companions.coinPercent('shiba', 'young') === 8, 'shiba young uses the base rate');
ok(companions.coinPercent('shiba', 'growth') === 13, 'growth adds +5 to the base rate');
ok(companions.coinPercent('shiba', 'awaken') === 18, 'awaken uses the published awaken rate, not a second +8');
ok(companions.coinPercent('owl', 'young') === 30 && companions.coinPercent('owl', 'awaken') === 50, 'owl 30 then 50');
ok(companions.coinPercent('panda', 'young') === 15 && companions.coinPercent('panda', 'growth') === 20 && companions.coinPercent('panda', 'awaken') === 28, 'panda 15, +5, then the published 28');
ok(companions.coinPercent('dragon', 'awaken') === 120, 'dragon awaken rate is the published 120');
ok(companions.skillScale('young') === 1 && companions.skillScale('growth') === 1 && companions.skillScale('awaken') === 1.5, 'skill x1.5 only at awaken');

const fresh = companions.normalize(null);
ok(fresh.coins === 500 && fresh.diamonds === 100, 'starter wallet is 500 coins and 100 diamonds');
ok(fresh.equipped === 'shiba' && fresh.pets.shiba.level === 1 && fresh.pets.shiba.stage === 'young', 'a read with no user id equips a juvenile 柴犬');
ok(Object.keys(fresh.pets).length === 1 && !fresh.pets.owl && !fresh.pets.panda && !fresh.pets.cat && !fresh.pets.dragon, 'the free start does not include SR or SSR');
ok(fresh.items.feed === 8 && fresh.cloths.neon && fresh.cloths.camelot, 'starter feed and tablecloth grants stay');
ok(companions.starterPetId('same-person') === companions.normalize({}, 'same-person').equipped, 'the same account keeps the same R across reads');
const seen = new Set();
for (let i = 0; i < 32; i++) seen.add(companions.starterPetId('acct-' + i));
ok(seen.has('shiba') && seen.has('blackcat') && seen.size === 2, 'accounts are split across the two R pets only');
const emptyRead = companions.normalize({}, 'alpha-user');
ok(emptyRead.equipped === companions.starterPetId('alpha-user') && emptyRead.pets[emptyRead.equipped].level === 1, 'an empty economy object uses that account\'s R');
const mock = {
  coins: 12850, diamonds: 420, pity: 0, pulls: 0, equipped: 'owl',
  pets: {
    owl: { level: 12, exp: 0, hunger: 90, intimacy: 85, stage: 'growth', shards: 0, frame: false },
    shiba: companions.blankPet('shiba'),
    cat: companions.blankPet('cat'),
    blackcat: companions.blankPet('blackcat'),
  },
  items: { feed: 8, potion: 0, double: 0, mvp_badge: 0, rename: 0 },
  universal: 0, cloths: { neon: true, camelot: true }, frames: {}, frame: '',
  daily: { day: '', pets: 0, potions: 0, doubles: 0, claimed: false },
  weekly: { week: '', vetoPacks: 0 }, pendingDouble: 0, speechFrame: false,
};
ok(companions.isUntouchedMock(mock), 'the design-mock seed is recognized');
const moved = companions.normalize(mock, 'alpha-user');
ok(moved.coins === 500 && moved.diamonds === 100 && moved.equipped === emptyRead.equipped && !moved.pets.owl && !moved.pets.cat, 'an untouched mock seed becomes the new start');
const played = JSON.parse(JSON.stringify(mock));
played.pulls = 1; played.pity = 1;
ok(!companions.isUntouchedMock(played) && companions.normalize(played, 'alpha-user').pets.owl.level === 12, 'a pulled account keeps the pets it already has');
const earned = JSON.parse(JSON.stringify(mock));
earned.coins = 13000;
ok(!companions.isUntouchedMock(earned) && companions.normalize(earned).coins === 13000, 'settlement gold is not reset to 500');

function pay(state, item) {
  return companions.apply(state, 'buy', { item }, { now: Date.parse('2026-12-10T04:00:00Z'), rng: () => 0.5, vetoCards: 1, gm: false });
}

let poor = companions.normalize(null);
poor.coins = 499;
let denied = companions.apply(poor, 'pull', { count: 1 }, { now: Date.now(), rng: () => 0.5 });
ok(denied.error && poor.coins === 499 && poor.pity === 0 && poor.pulls === 0, 'a pull without 500 coins changes nothing');

let one = companions.normalize(null);
one.coins = 500; one.pity = 0; one.pulls = 0; one.pets = {};
let got = companions.apply(one, 'pull', { count: 1 }, { now: Date.now(), rng: () => 0.99 });
ok(!got.error && got.state.coins === 0 && got.state.pity === 1 && got.result.rolls[0].rarity === 'R', '500 coins buys one R and pity becomes 1');
ok(got.state.pets[got.result.rolls[0].pet] && got.state.pets[got.result.rolls[0].pet].shards === 0, 'first copy is the pet, not shards');

let dup = companions.normalize(got.state);
const dupId = got.result.rolls[0].pet;
dup.coins = 500;
let again = companions.apply(dup, 'pull', { count: 1 }, { now: Date.now(), rng: () => 0 });
// rng 0 is SSR, not necessarily the same pet. Force a duplicate by scripting the same rarity band
// and checking the duplicate path with an explicit second R of a known pet via pull script.
ok(again.state.pity === 0 && again.result.rolls[0].rarity === 'SSR', 'rng 0 is SSR and resets pity');

let same = companions.normalize(null);
same.coins = 1000; same.pity = 3; same.pulls = 3; same.pets = { shiba: companions.blankPet('shiba') };
let dupR = companions.apply(same, 'pull', { count: 1 }, { now: Date.now(), rng: () => 0.99, pick: () => 'shiba' });
ok(dupR.result.rolls[0].duplicate === true && dupR.state.pets.shiba.shards === 10 && !dupR.result.rolls[0].granted, 'a duplicate pet becomes 10 shards');

let pity = companions.normalize(null);
pity.coins = 500; pity.pity = 49; pity.pulls = 49; pity.pets = {};
let forced = companions.apply(pity, 'pull', { count: 1 }, { now: Date.now(), rng: () => 0.99 });
ok(forced.result.rolls[0].rarity === 'SSR' && forced.result.rolls[0].pity === true && forced.state.pity === 0, 'the 50th pull without an SSR is the hard pity SSR');

let ten = companions.normalize(null);
ten.coins = 4499; ten.pets = {};
let short = companions.apply(ten, 'pull', { count: 10 }, { now: Date.now(), rng: () => 0.99 });
ok(short.error && ten.coins === 4499 && ten.pity === 0, 'a ten-pull needs 4500');
ten.coins = 4500;
let box = companions.apply(ten, 'pull', { count: 10 }, { now: Date.now(), rng: () => 0.99, pick: () => 'shiba' });
ok(!box.error && box.state.coins === 0 && box.result.rolls.length === 10, '4500 coins buys ten pulls');
ok(box.result.rolls.some(r => r.rarity === 'SR' || r.rarity === 'SSR'), 'a ten-pull with all R rolls still guarantees one SR+');
ok(box.result.rolls.filter(r => r.guaranteed).length === 1, 'the guarantee upgrades exactly one roll');
ok(box.state.pity === 10, 'a guaranteed SR does not reset SSR pity');

let pityTen = companions.normalize(null);
pityTen.coins = 4500; pityTen.pity = 49; pityTen.pulls = 49; pityTen.pets = {};
let pityBox = companions.apply(pityTen, 'pull', { count: 10 }, { now: Date.now(), rng: () => 0.99, pick: () => 'dragon' });
ok(pityBox.result.rolls[0].rarity === 'SSR' && pityBox.result.rolls[0].pity === true, 'hard pity fires on the first card of a ten-pull');
ok(pityBox.state.pity === 9, 'pity restarts after that SSR and counts the later nine');

let feed = companions.normalize(null);
feed.coins = 100;
let bought = pay(feed, 'royal_feed');
ok(!bought.error && bought.state.coins === 0 && bought.state.items.feed === 9, 'feed costs 100 and stacks on the starter 8');
let ate = companions.apply(bought.state, 'use', { item: 'royal_feed' }, { now: Date.now(), rng: () => 0.5 });
ok(ate.state.items.feed === 8 && ate.state.pets[bought.state.equipped].hunger === 100, 'feeding adds 30 hunger and caps at 100');

let potion = companions.normalize(null);
potion.daily = { day: '2026-12-10', pets: 0, potions: 5, doubles: 0, claimed: false };
potion.coins = 2500;
let blocked = pay(potion, 'exp_potion');
ok(blocked.error, 'the fifth potion of the day is refused');
potion.daily.potions = 4;
let fifth = companions.apply(potion, 'buy', { item: 'exp_potion' }, { now: Date.parse('2026-12-10T04:00:00Z'), rng: () => 0.5, vetoCards: 1, gm: false });
ok(!fifth.error && fifth.state.daily.potions === 5 && fifth.state.items.potion === 1, 'the fifth purchase of the day is the last one that succeeds');

let dbl = companions.normalize(null);
dbl.daily = { day: '2026-12-10', pets: 0, potions: 0, doubles: 3, claimed: false };
dbl.coins = 900;
ok(pay(dbl, 'double_gold').error, 'double-gold card stops at 3 a day');

let veto = companions.normalize(null);
veto.coins = 400; veto.weekly = { week: companions.hkStamp(Date.parse('2026-12-10T04:00:00Z')).week, vetoPacks: 3 };
ok(companions.apply(veto, 'buy', { item: 'veto_pack' }, { now: Date.parse('2026-12-10T04:00:00Z'), rng: () => 0.5, vetoCards: 1, gm: false }).error, 'veto packs stop at 3 a week');
let gmPack = companions.apply(veto, 'buy', { item: 'veto_pack' }, { now: Date.parse('2026-12-10T04:00:00Z'), rng: () => 0.5, vetoCards: 999, gm: true });
ok(!gmPack.error && gmPack.result.gmVeto === true && gmPack.state.coins === 0, 'GM can buy the pack and stays unlimited');

let day = companions.normalize(null);
const morning = Date.parse('2026-12-10T01:00:00Z');
let claim = companions.apply(day, 'claim', {}, { now: morning, rng: () => 0.5 });
ok(!claim.error && claim.state.coins === 500 + 50 && claim.state.items.feed === 9, 'daily pack gives 50 coins and 1 feed');
ok(companions.apply(claim.state, 'claim', {}, { now: morning, rng: () => 0.5 }).error, 'daily pack is once per Hong Kong day');

let evo = companions.normalize(null);
evo.pets = { shiba: companions.blankPet('shiba') };
evo.pets.shiba.level = 10; evo.pets.shiba.intimacy = 60; evo.pets.shiba.shards = 10;
evo.coins = 500; evo.equipped = 'shiba';
let grew = companions.apply(evo, 'evolve', { pet: 'shiba' }, { now: Date.now(), rng: () => 0.5 });
ok(!grew.error && grew.state.pets.shiba.stage === 'growth' && grew.state.coins === 0 && grew.state.pets.shiba.shards === 0, 'growth spends 500 coins and 10 shards');
ok(companions.coinPercent('shiba', grew.state.pets.shiba.stage) === 13, 'growth coin rate is base +5');

let early = companions.normalize(grew.state);
early.pets.shiba.level = 9;
early.coins = 500; early.pets.shiba.shards = 10; early.pets.shiba.intimacy = 100;
ok(companions.apply(early, 'evolve', { pet: 'shiba' }, { now: Date.now(), rng: () => 0.5 }).error, 'growth refuses level 9');

let awake = companions.normalize(null);
awake.pets = { owl: Object.assign(companions.blankPet('owl'), { level: 20, intimacy: 90, stage: 'growth', shards: 20 }) };
awake.universal = 10; awake.coins = 2000; awake.equipped = 'owl';
let woke = companions.apply(awake, 'evolve', { pet: 'owl' }, { now: Date.now(), rng: () => 0.5 });
ok(!woke.error && woke.state.pets.owl.stage === 'awaken' && woke.state.pets.owl.shards === 0 && woke.state.universal === 0 && woke.state.coins === 0, 'awaken spends 30 shards, universal filling the gap');
ok(woke.state.pets.owl.frame === true, 'awaken unlocks the pet frame');

let stroke = companions.normalize(null);
stroke.daily = { day: '2026-12-10', pets: 0, potions: 0, doubles: 0, claimed: true };
const strokeId = stroke.equipped;
const beforeExp = stroke.pets[strokeId].exp;
const beforeLove = stroke.pets[strokeId].intimacy;
let pat = companions.apply(stroke, 'pet', {}, { now: Date.parse('2026-12-10T04:00:00Z'), rng: () => 0.5 });
ok(pat.state.pets[strokeId].intimacy === beforeLove + 5 && pat.state.pets[strokeId].exp === beforeExp + 20 && pat.state.daily.pets === 1, 'the first pat gives 5 intimacy and 20 EXP');
pat.state.daily.pets = 3;
let dry = companions.apply(pat.state, 'pet', {}, { now: Date.parse('2026-12-10T05:00:00Z'), rng: () => 0.5 });
ok(!dry.error && dry.state.daily.pets === 3 && dry.state.pets[strokeId].intimacy === beforeLove + 5, 'the fourth pat the same day gives no stats');

function settled(state, ctx, rng) {
  return companions.settle(companions.normalize(state), ctx, rng || (() => 0.99));
}
let win = companions.normalize(null);
win.pendingDouble = 0;
win.equipped = 'owl';
win.pets.owl = Object.assign(companions.blankPet('owl'), { level: 12, hunger: 90, intimacy: 85, stage: 'growth', exp: 0 });
let winR = settled(win, { won: true, mvp: false, evilWin: false, aura: 0, teamSizes: [] });
ok(winR.grant.coins === Math.round(100 * (1 + companions.coinPercent('owl', 'growth') / 100)), 'a win pays base 100 times the equipped growth rate');
ok(winR.grant.exp === 60 && winR.state.pets.owl.hunger === 80, 'a full pet gains 60 EXP and loses 10 hunger');

let hungry = companions.normalize(null);
hungry.equipped = 'owl';
hungry.pets.owl = Object.assign(companions.blankPet('owl'), { hunger: 30, stage: 'young' });
let hungryR = settled(hungry, { won: false, mvp: false, evilWin: false, aura: 0, teamSizes: [] });
ok(hungryR.grant.exp === 17, 'hunger at 30% halves the 35 lose EXP, rounding down');

let loyal = companions.normalize(null);
loyal.equipped = 'shiba';
loyal.pets.shiba.stage = 'young';
let loyalR = settled(loyal, { won: true, mvp: false, evilWin: false, aura: 0, teamSizes: [5, 5, 5, 3] }, () => 0.99);
ok(loyalR.grant.flat >= 100 && loyalR.grant.notes.some(n => n.indexOf('忠誠護衛') === 0), 'two full 5-person missions pay the shiba skill twice and stop');

let cat = companions.normalize(null);
cat.equipped = 'cat';
cat.pets.cat = Object.assign(companions.blankPet('cat'), { stage: 'young' });
let catR = settled(cat, { won: true, mvp: false, evilWin: false, aura: 0, teamSizes: [] }, () => 0.0);
ok(catR.grant.diamonds === 30 && catR.grant.notes.some(n => n.indexOf('橫財就手') === 0), 'lucky cat rng 0 drops the 30-diamond packet');
let catMiss = settled(cat, { won: true, mvp: false, evilWin: false, aura: 0, teamSizes: [] }, () => 0.99);
ok(catMiss.grant.diamonds === 0 && catMiss.grant.packet >= 50 && catMiss.grant.packet <= 150, 'lucky cat still drops 50-150 coins when diamonds miss');

let dragon = companions.normalize(null);
dragon.equipped = 'dragon';
dragon.pets.dragon = Object.assign(companions.blankPet('dragon'), { stage: 'awaken' });
let dragR = settled(dragon, { won: true, mvp: true, evilWin: false, aura: 0, teamSizes: [] }, () => 0.99);
ok(dragR.state.speechFrame === true, 'grail dragon MVP unlocks the gold speech frame');
ok(dragR.grant.exp === Math.round(60 * 2.25), 'awaken multiplies the dragon 1.5 by the 1.5 skill scale');

let doubled = companions.normalize(null);
doubled.pendingDouble = 1;
doubled.equipped = 'owl';
doubled.pets.owl = Object.assign(companions.blankPet('owl'), { level: 12, hunger: 90, intimacy: 85, stage: 'growth', exp: 0 });
let dubR = settled(doubled, { won: true, mvp: false, evilWin: false, aura: 20, teamSizes: [] }, () => 0.99);
const rate = companions.coinPercent('owl', 'growth') + 20;
ok(dubR.grant.coins === Math.round(100 * (1 + rate / 100)) * 2 && dubR.state.pendingDouble === 0, 'aura adds before the double card multiplies the total');

const nasty = {
  id: 'p1', name: '梅林本人', role: 'merlin', side: 'good', myVote: false, questVote: 'fail',
  pet: { id: 'owl', level: 12, stage: 'growth', rarity: 'SR', role: 'assassin', side: 'evil', vote: 'fail', questVote: false },
};
const pub = companions.publicPet(nasty.pet);
ok(pub && pub.id === 'owl' && pub.level === 12, 'public pet keeps the visible companion');
const pubJson = JSON.stringify(pub);
ok(!/merlin|assassin|role|side|vote|quest|fail|梅林|刺客/.test(pubJson), 'public pet drops hidden role and ballot fields');

const bubble = companions.publicBubble('懷疑眼神');
ok(bubble === '懷疑眼神', 'the suspicion bubble is a cosmetic line');
ok(companions.publicBubble('我係梅林') === null, 'a bubble cannot carry a role');
ok(companions.publicBubble('3號投了失敗') === null, 'a bubble cannot carry a ballot');
ok(companions.publicBubble('好人贏') === null, 'a bubble cannot announce a side');

const room = {
  pin: '9081',
  settings: { mic: true, voice: 'hand', cloth: 'neon', pin: '9081' },
  bubbles: [{ id: 'abc', text: '加油' }, { id: 'abc', text: '他係刺客' }],
  hands: { abc: true },
  voiceGrant: 'abc',
};
const slice = companions.publicRoomSlice(room);
ok(slice.locked === true && slice.cloth === 'neon' && slice.voice === 'hand', 'room slice publishes cloth, lock, and voice mode');
ok(!JSON.stringify(slice).includes('9081') && !JSON.stringify(slice).includes('pin'), 'room slice never includes the password');
ok(slice.bubbles.length === 1 && slice.bubbles[0].text === '加油', 'leaky bubble text is dropped before it leaves the server');

const grant = companions.publicGrant({ coins: 80, exp: 60, diamonds: 0, notes: ['忠誠護衛 +50', '梅林投了失敗'] });
ok(grant.notes.length === 1 && grant.notes[0].indexOf('忠誠護衛') === 0, 'settlement text keeps the skill and drops the ballot');

ok(companions.PETS.dragon.art === 'dragon' && companions.PETS.cat.name === '旺角招財貓', 'the six pets use the supplied names');
ok(Object.keys(companions.PETS).length === 6, 'there are six pets and no extra characters');

console.log('companions unit tests passed');

const { spawn } = require('child_process');
const { io } = require('socket.io-client');
const fs = require('fs');
const path = require('path');
const PORT = 3391;
const URL = 'http://127.0.0.1:' + PORT;
const DATA = path.join('/tmp', 'av-pets-' + Date.now());
fs.mkdirSync(DATA, { recursive: true });

function waitHealth() {
  const http = require('http');
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not boot')), 15000);
    const tick = () => {
      http.get(URL + '/healthz', res => { res.resume(); if (res.statusCode === 200) { clearTimeout(t); resolve(); } else setTimeout(tick, 150); }).on('error', () => setTimeout(tick, 150));
    };
    tick();
  });
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function until(f, ms = 8000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (f()) return; await sleep(40); }
  throw new Error('timeout');
}

(async () => {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: Object.assign({}, process.env, { PORT: String(PORT), DATA_DIR: DATA, GM_EMAIL: 'nobody-gm@example.com' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout.on('data', d => { log += d; });
  child.stderr.on('data', d => { log += d; });
  const finish = (code) => { child.kill('SIGTERM'); process.exit(code); };
  try {
    await waitHealth();
    const secret = ['role', 'side', 'questVote', 'myVote', 'ballot', '梅林', '刺客', '好人', '壞人'];
    const mk = async (name) => {
      const s = io(URL, { transports: ['websocket'], forceNew: true });
      const c = { s, st: null, pid: 'pet' + name + Math.random().toString(36).slice(2, 8) };
      c.emit = (e, d) => new Promise(r => s.emit(e, d, r));
      c.act = (t, d) => c.emit('act', { type: t, data: d });
      s.on('state', st => c.st = st);
      await new Promise(r => s.on('connect', r));
      await c.emit('hello', { pid: c.pid, name });
      return c;
    };
    const host = await mk('房主');
    const pin = '9081';
    const made = await host.emit('create');
    ok(made.room, 'host creates a room');
    await until(() => host.st && host.st.code === made.room);
    const pet = host.st.seats.find(s => s && s.pet);
    ok(pet && (pet.pet.id === 'shiba' || pet.pet.id === 'blackcat') && pet.pet.level === 1 && pet.pet.stage === 'young' && pet.pet.rarity === 'R' && Object.keys(pet.pet).sort().join() === 'id,level,rarity,stage', 'seat pet is the free juvenile R and hides roles');
    ok((await host.act('password', { pin })).ok, 'host sets a 4-digit room password');
    ok((await host.act('cloth', { cloth: 'neon' })).ok, 'host applies the neon cloth they own');
    await until(() => host.st.settings && host.st.settings.cloth === 'neon' && host.st.locked === true);
    const dumped = JSON.stringify(host.st);
    ok(!dumped.includes(pin) && !dumped.includes('"pin"'), 'room state does not contain the password');
    for (const word of secret) ok(!dumped.includes(word), 'lobby payload has no ' + word);

    const guest = await mk('訪客');
    const denied = await guest.emit('join', { code: made.room });
    ok(denied.locked && !denied.room, 'join without the password is refused');
    const joined = await guest.emit('join', { code: made.room, pin });
    ok(joined.room === made.room, 'join with the password enters');
    ok((await guest.act('sit', { seat: 2 })).ok, 'guest sits before sending a bubble');
    const badBub = await guest.emit('pet:bubble', { text: '我係梅林' });
    ok(badBub.error, 'a role bubble is rejected');
    ok((await guest.emit('pet:bubble', { text: '加油' })).ok, 'a cosmetic bubble is accepted');
    await until(() => guest.st && (guest.st.bubbles || []).some(b => b.text === '加油'));
    ok(!(guest.st.bubbles || []).some(b => /梅林|刺客|失敗/.test(b.text)), 'only the safe bubble is in the room');

    const auth = await fetch(URL + '/api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey: 'petguest' + Date.now() }) }).then(r => r.json());
    const pull = await fetch(URL + '/api/companions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: JSON.stringify({ op: 'pull', count: 1 }) }).then(r => r.json());
    ok(pull.ok && pull.pulls === 1 && pull.coins === 0 && (pull.pity === 1 || pull.pity === 0), 'server pull spends the starting 500 coins and counts pity');
    const againRes = await fetch(URL + '/api/companions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: JSON.stringify({ op: 'pull', count: 1 }) });
    const again = await againRes.json();
    const saved = await fetch(URL + '/api/companions', { headers: { authorization: 'Bearer ' + auth.token } }).then(r => r.json());
    ok(againRes.status === 400 && again.error && saved.pity === pull.pity && saved.pulls === 1, 'a second pull is refused and does not reset pity');

    const players = [host, guest];
    for (let i = 0; i < 3; i++) players.push(await mk('騎士' + i));
    for (const p of players.slice(1)) {
      if (!p.st || p.st.code !== made.room) await p.emit('join', { code: made.room, pin });
    }
    await host.act('capacity', { n: 5 });
    await until(() => host.st.capacity === 5);
    for (let i = 1; i < 5; i++) ok((await players[i].act('sit', { seat: i + 1 })).ok, 'seat ' + (i + 1));
    await until(() => host.st.seated === 5);
    ok((await host.act('start')).ok, 'game starts with the existing rules');
    await until(() => players.every(p => p.st.game && p.st.game.me && p.st.game.me.role));
    for (const p of players) {
      const raw = JSON.stringify({ seats: p.st.game.seats, bubbles: p.st.bubbles, rewards: p.st.game.petRewards, says: p.st.says });
      ok(!p.st.game.seats.some(s => s.role || s.side || s.questVote || s.myVote), 'other seats stay unrevealed');
      for (const s of p.st.game.seats) if (s.pet) ok(Object.keys(s.pet).every(k => ['id', 'level', 'stage', 'rarity'].includes(k)), 'in-game pet fields stay public');
      ok(!/questVote|myVote|ballot/.test(raw), 'new fields do not carry a ballot');
      ok(p.st.game.me.role, 'the player still receives their own role');
    }
    players.forEach(p => p.s.close());
    console.log('companions room payload tests passed');
    finish(0);
  } catch (e) {
    console.error(e && e.stack || e);
    console.error(log.slice(-2000));
    finish(1);
  }
})();
