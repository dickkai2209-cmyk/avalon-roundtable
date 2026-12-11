// Companion economy: levels, gacha, pity, evolution, settlement, and public payloads.
const assert = require('assert');
const companions = require('../companions');

const ok = (c, m) => { assert.ok(c, m); console.log('ok -', m); };

ok(companions.expToNext(1) === 100, 'level 1 needs 100 EXP');
ok(companions.expToNext(2) === 140, 'level 2 needs 140 EXP');
ok(companions.expToNext(12) === 100 + 11 * 40, 'level 12 uses 100+(level-1)*40');
ok(companions.expToNext(40) === null, 'level 40 does not ask for another level');
ok(companions.expToNext(39) === 100 + 38 * 40, 'level 39 still needs EXP');

const owl = companions.blankPet('owl');
companions.grantExp(owl, 100);
ok(owl.level === 2 && owl.exp === 0, '100 EXP levels a new pet from 1 to 2');
companions.grantExp(owl, 139);
ok(owl.level === 2 && owl.exp === 139, 'one short of the next level stays put');
companions.grantExp(owl, 1);
ok(owl.level === 3 && owl.exp === 0, 'crossing the threshold levels up');

let cap = companions.blankPet('shiba');
cap.level = 40; cap.exp = 0;
companions.grantExp(cap, 5000);
ok(cap.level === 40, 'level stops at 40');

ok(companions.coinPercent('shiba', 'young') === 8, 'shiba young uses the base rate');
ok(companions.coinPercent('shiba', 'growth') === 13, 'growth adds +5 to the base rate');
ok(companions.coinPercent('shiba', 'awaken') === 18, 'awaken uses the published awaken rate, not a second +8');
ok(companions.coinPercent('owl', 'young') === 30 && companions.coinPercent('owl', 'awaken') === 50, 'owl 30 then 50');
ok(companions.coinPercent('panda', 'young') === 15 && companions.coinPercent('panda', 'growth') === 20 && companions.coinPercent('panda', 'awaken') === 28, 'panda 15, +5, then the published 28');
ok(companions.coinPercent('dragon', 'awaken') === 120, 'dragon awaken rate is the published 120');
ok(companions.skillScale('young') === 1 && companions.skillScale('growth') === 1 && companions.skillScale('awaken') === 1.5, 'skill x1.5 only at awaken');

const fresh = companions.normalize(null);
ok(fresh.coins === 2500 && fresh.diamonds === 100, 'starter balances are 2500 coins and 100 diamonds');
ok(fresh.regBonus === false, 'a fresh account has not received the registration bonus');
ok(['shiba', 'blackcat', 'bunny', 'hamster'].includes(fresh.equipped) && fresh.pets[fresh.equipped].level === 1 && fresh.pets[fresh.equipped].stage === 'young', 'starter pet is one random R at Lv.1');
ok(fresh.pets[fresh.equipped].exp === 0 && fresh.pets[fresh.equipped].hunger === 100 && fresh.pets[fresh.equipped].intimacy === 0, 'a fresh pet starts at 0 EXP, 100% hunger, 0 intimacy');
ok(Object.keys(fresh.pets).length === 1, 'starter collection is a single R pet');
ok(companions.blankPet('owl').hunger === 100 && companions.blankPet('owl').intimacy === 0, 'every new pet starts at 100% hunger and 0 intimacy');
ok(fresh.items.feed === 8, 'starter backpack holds 8 feed');

// Registration bonus: starter 2500 + one-time 2000 = 4500, never twice.
let reg = companions.normalize(null);
let first = companions.grantRegistrationBonus(reg);
ok(first.granted === true && first.state.coins === 4500 && first.state.regBonus === true, 'first registration pays +2000 for 4500 total');
let second = companions.grantRegistrationBonus(first.state);
ok(second.granted === false && second.state.coins === 4500, 'a second registration pays nothing');
let kept = companions.normalize(JSON.parse(JSON.stringify(first.state)));
ok(kept.regBonus === true && kept.coins === 4500, 'the bonus flag survives a save/load round-trip');
let old = companions.normalize({ coins: 500, diamonds: 100 });
ok(old.regBonus === false, 'an economy saved before the bonus keeps the flag off');

function pay(state, item) {
  return companions.apply(state, 'buy', { item }, { now: Date.parse('2026-12-10T04:00:00Z'), rng: () => 0.5, vetoCards: 1, gm: false });
}

let poor = companions.normalize(null);
poor.coins = 499;
let denied = companions.apply(poor, 'pull', { count: 1 }, { now: Date.now(), rng: () => 0.5 });
ok(denied.error && poor.coins === 499 && poor.pity === 0 && poor.pulls === 0, 'a pull without 500 coins changes nothing');

let one = companions.normalize(null);
one.coins = 500; one.pity = 0; one.pulls = 0; one.pets = {};
let got = companions.apply(one, 'pull', { count: 1 }, { now: Date.now(), rng: () => 0.5 });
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
let dupR = companions.apply(same, 'pull', { count: 1 }, { now: Date.now(), rng: () => 0.5, pick: () => 'shiba' });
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
let box = companions.apply(ten, 'pull', { count: 10 }, { now: Date.now(), rng: () => 0.5, pick: () => 'shiba' });
ok(!box.error && box.state.coins === 0 && box.result.rolls.length === 10, '4500 coins buys ten pulls');
ok(box.result.rolls.some(r => r.rarity === 'SR' || r.rarity === 'SSR'), 'a ten-pull with all R rolls still guarantees one SR+');
ok(box.result.rolls.filter(r => r.guaranteed).length === 1, 'the guarantee upgrades exactly one roll');
ok(box.state.pity === 10, 'a guaranteed SR does not reset SSR pity');

let pityTen = companions.normalize(null);
pityTen.coins = 4500; pityTen.pity = 49; pityTen.pulls = 49; pityTen.pets = {};
let pityBox = companions.apply(pityTen, 'pull', { count: 10 }, { now: Date.now(), rng: () => 0.5, pick: () => 'dragon' });
ok(pityBox.result.rolls[0].rarity === 'SSR' && pityBox.result.rolls[0].pity === true, 'hard pity fires on the first card of a ten-pull');
ok(pityBox.state.pity === 9, 'pity restarts after that SSR and counts the later nine');

// New rate table: SSR 3%, SR 30%, R 50%, items 17%.
let bands = companions.normalize(null);
bands.coins = 2000; bands.pets = {}; bands.pity = 0; bands.pulls = 0;
let b1 = companions.apply(bands, 'pull', { count: 1 }, { now: Date.now(), rng: () => 0.01 });
ok(b1.result.rolls[0].rarity === 'SSR', 'rng 0.01 is SSR (3%)');
let b2 = companions.apply(b1.state, 'pull', { count: 1 }, { now: Date.now(), rng: () => 0.1 });
ok(b2.result.rolls[0].rarity === 'SR', 'rng 0.10 is SR (30%)');
let b3 = companions.apply(b2.state, 'pull', { count: 1 }, { now: Date.now(), rng: () => 0.5 });
ok(b3.result.rolls[0].rarity === 'R', 'rng 0.50 is R (50%)');
let b4 = companions.apply(b3.state, 'pull', { count: 1 }, { now: Date.now(), rng: () => 0.9 });
ok(b4.result.rolls[0].rarity === 'ITEM' && b4.result.rolls[0].item === 'universal_shard' && b4.state.universal === 3, 'rng 0.90 is an item (17%) and it lands in the backpack');

// Ten-pull guarantee: an item in the last slot is replaced by the SR pet
// and the item is not kept.
function seqRng(values) { let i = 0; return () => values[i++ % values.length]; }
let itemTen = companions.normalize(null);
itemTen.coins = 4500; itemTen.pets = {}; itemTen.pity = 0; itemTen.pulls = 0;
let itemBox = companions.apply(itemTen, 'pull', { count: 10 }, { now: Date.now(), rng: seqRng([0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.9, 0.9]), pick: () => 'shiba' });
ok(itemBox.result.rolls[9].rarity === 'SR' && itemBox.result.rolls[9].guaranteed === true, 'the guarantee replaces an item last roll with an SR pet');
ok(itemBox.state.universal === 0 && !itemBox.result.rolls.some(r => r.item), 'the replaced item is taken back');

// A veto pack is never rolled while the player already holds 30 veto cards.
let vetoFull = companions.normalize(null);
vetoFull.coins = 500; vetoFull.pets = {};
let noVeto = companions.apply(vetoFull, 'pull', { count: 1 }, { now: Date.now(), rng: seqRng([0.9, 0.7]), vetoCards: 30 });
ok(noVeto.result.rolls[0].item === 'double_gold' && !noVeto.result.vetoCard, 'at 30 veto cards the item pool skips veto packs');
let vetoRoom = companions.normalize(null);
vetoRoom.coins = 500; vetoRoom.pets = {};
let yesVeto = companions.apply(vetoRoom, 'pull', { count: 1 }, { now: Date.now(), rng: seqRng([0.9, 0.7]), vetoCards: 1 });
ok(yesVeto.result.rolls[0].item === 'veto_pack' && yesVeto.result.vetoCard === 1, 'below the cap a veto pack can drop and is reported for the server to add');

// The starter pack never grants an SR: a random R pet instead.
let pack = companions.normalize(null);
pack.diamonds = 180; pack.pets = {};
let packed = pay(pack, 'starter_pack');
ok(!packed.error && ['shiba', 'blackcat', 'bunny', 'hamster'].includes(packed.result.pet) && packed.state.pets[packed.result.pet], 'the starter pack grants a random R pet, never an SR');

let feed = companions.normalize(null);
feed.coins = 100;
let bought = pay(feed, 'royal_feed');
ok(!bought.error && bought.state.coins === 0 && bought.state.items.feed === 9, 'feed costs 100 and stacks on the starter 8');
let ate = companions.apply(bought.state, 'use', { item: 'royal_feed' }, { now: Date.now(), rng: () => 0.5 });
ok(ate.state.items.feed === 8 && ate.state.pets[ate.state.equipped].hunger === 100, 'feeding adds 30 hunger and caps at 100');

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
ok(!gmPack.error && gmPack.result.gmVeto === true && gmPack.state.coins === 400, 'GM can buy the pack for free and stays unlimited');

let day = companions.normalize(null);
const morning = Date.parse('2026-12-10T01:00:00Z');
let claim = companions.apply(day, 'claim', {}, { now: morning, rng: () => 0.5 });
ok(!claim.error && claim.state.coins === 2500 + 50 && claim.state.items.feed === 9, 'daily pack gives 50 coins and 1 feed');
ok(companions.apply(claim.state, 'claim', {}, { now: morning, rng: () => 0.5 }).error, 'daily pack is once per Hong Kong day');

let evo = companions.normalize(null);
evo.pets = { shiba: companions.blankPet('shiba') };
evo.pets.shiba.level = 20; evo.pets.shiba.intimacy = 60; evo.pets.shiba.shards = 10;
evo.coins = 500; evo.equipped = 'shiba';
let grew = companions.apply(evo, 'evolve', { pet: 'shiba' }, { now: Date.now(), rng: () => 0.5 });
ok(!grew.error && grew.state.pets.shiba.stage === 'growth' && grew.state.coins === 0 && grew.state.pets.shiba.shards === 0, 'growth spends 500 coins and 10 shards');
ok(companions.coinPercent('shiba', grew.state.pets.shiba.stage) === 13, 'growth coin rate is base +5');

let early = companions.normalize(grew.state);
early.pets.shiba.level = 19;
early.coins = 500; early.pets.shiba.shards = 10; early.pets.shiba.intimacy = 100;
ok(companions.apply(early, 'evolve', { pet: 'shiba' }, { now: Date.now(), rng: () => 0.5 }).error, 'growth refuses level 19');

let awake = companions.normalize(null);
awake.pets = { owl: Object.assign(companions.blankPet('owl'), { level: 40, intimacy: 90, stage: 'growth', shards: 20 }) };
awake.universal = 10; awake.coins = 2000; awake.equipped = 'owl';
let woke = companions.apply(awake, 'evolve', { pet: 'owl' }, { now: Date.now(), rng: () => 0.5 });
ok(!woke.error && woke.state.pets.owl.stage === 'awaken' && woke.state.pets.owl.shards === 0 && woke.state.universal === 0 && woke.state.coins === 0, 'awaken spends 30 shards, universal filling the gap');
ok(woke.state.pets.owl.frame === true, 'awaken unlocks the pet frame');

// Evolution art by stage: base, Lv.20 growth, Lv.40 awaken.
ok(companions.petArt('shiba', 'young') === 'shiba', 'young art is the base image');
ok(companions.petArt('shiba', 'growth') === 'shiba-growth', 'growth art is the Lv.20 image');
ok(companions.petArt('dragon', 'awaken') === 'dragon-awaken', 'awaken art is the Lv.40 image');

// GM: unlimited coins and diamonds, and every pet unlocked.
let gmState = companions.normalize(null, true);
ok(Object.keys(gmState.pets).length === 10 && ['shiba', 'blackcat', 'bunny', 'hamster', 'owl', 'panda', 'moonwolf', 'fairy', 'cat', 'dragon'].every(id => gmState.pets[id]), 'GM normalize grants all ten pets');
ok(gmState.pets.cat.level === 1 && gmState.pets.cat.exp === 0 && gmState.pets.cat.hunger === 100 && gmState.pets.cat.intimacy === 0, 'GM granted pets start fresh at Lv.1');
let gmPull = companions.apply(companions.normalize(null, true), 'pull', { count: 1 }, { now: Date.now(), rng: () => 0.5, gm: true });
ok(!gmPull.error && gmPull.state.coins === 2500 && gmPull.result.cost === 0, 'GM single pull is free with 0 coins spent');
let gmBroke = companions.normalize(null, true);
gmBroke.coins = 0;
let gmFree = companions.apply(gmBroke, 'pull', { count: 10 }, { now: Date.now(), rng: () => 0.5, gm: true });
ok(!gmFree.error && gmFree.state.coins === 0 && gmFree.result.rolls.length === 10 && gmFree.result.cost === 0, 'GM ten-pull is free with 0 coins and 10 rolls');
let gmBuy = companions.apply(companions.normalize(null, true), 'buy', { item: 'universal_shard' }, { now: Date.now(), rng: () => 0.5, gm: true });
ok(!gmBuy.error && gmBuy.state.diamonds === 100 && gmBuy.state.universal === 1, 'GM diamond buy is free and the item is granted');

// GM evolution is free (coins and shards), but the level / intimacy gates stay.
let gmEvo = companions.normalize(null, true);
gmEvo.pets.shiba.level = 20; gmEvo.pets.shiba.intimacy = 60; gmEvo.pets.shiba.shards = 0;
gmEvo.coins = 0; gmEvo.equipped = 'shiba';
let gmGrew = companions.apply(gmEvo, 'evolve', { pet: 'shiba' }, { now: Date.now(), rng: () => 0.5, gm: true });
ok(!gmGrew.error && gmGrew.state.pets.shiba.stage === 'growth' && gmGrew.state.coins === 0 && gmGrew.state.pets.shiba.shards === 0 && gmGrew.result.gmFree === true, 'GM growth is free with 0 coins and 0 shards');
let gmEarly = companions.normalize(null, true);
gmEarly.pets.shiba.level = 19; gmEarly.pets.shiba.intimacy = 100; gmEarly.coins = 0; gmEarly.equipped = 'shiba';
ok(companions.apply(gmEarly, 'evolve', { pet: 'shiba' }, { now: Date.now(), rng: () => 0.5, gm: true }).error, 'GM growth still refuses level 19');
let gmAwake = companions.normalize(null, true);
gmAwake.pets.owl = Object.assign(companions.blankPet('owl'), { level: 40, intimacy: 90, stage: 'growth', shards: 0 });
gmAwake.universal = 0; gmAwake.coins = 0; gmAwake.equipped = 'owl';
let gmWoke = companions.apply(gmAwake, 'evolve', { pet: 'owl' }, { now: Date.now(), rng: () => 0.5, gm: true });
ok(!gmWoke.error && gmWoke.state.pets.owl.stage === 'awaken' && gmWoke.state.coins === 0 && gmWoke.state.universal === 0 && gmWoke.state.pets.owl.frame === true && gmWoke.result.gmFree === true, 'GM awaken is free with 0 coins and 0 shards, frame unlocked');
let poorEvo = companions.normalize(null);
poorEvo.pets = { shiba: companions.blankPet('shiba') };
poorEvo.pets.shiba.level = 20; poorEvo.pets.shiba.intimacy = 60; poorEvo.pets.shiba.shards = 0;
poorEvo.coins = 0; poorEvo.equipped = 'shiba';
ok(companions.apply(poorEvo, 'evolve', { pet: 'shiba' }, { now: Date.now(), rng: () => 0.5 }).error, 'non-GM growth with 0 coins is still refused');
let gmView = companions.clientView(null, true);
ok(Object.keys(gmView.pets).length === 10, 'GM client view lists all ten pets');
let humanView = companions.clientView(null, false);
ok(Object.keys(humanView.pets).length === 1, 'non-GM client view still starts with one pet');

let stroke = companions.normalize(null);
stroke.daily = { day: '2026-12-10', pets: 0, potions: 0, doubles: 0, claimed: true };
const beforeExp = stroke.pets[stroke.equipped].exp;
let pat = companions.apply(stroke, 'pet', {}, { now: Date.parse('2026-12-10T04:00:00Z'), rng: () => 0.5 });
ok(pat.state.pets[pat.state.equipped].intimacy === 5 && pat.state.pets[pat.state.equipped].exp === beforeExp + 20 && pat.state.daily.pets === 1, 'the first pat gives 5 intimacy and 20 EXP');
pat.state.daily.pets = 3;
let dry = companions.apply(pat.state, 'pet', {}, { now: Date.parse('2026-12-10T05:00:00Z'), rng: () => 0.5 });
ok(!dry.error && dry.state.daily.pets === 3 && dry.state.pets[dry.state.equipped].intimacy === 5, 'the fourth pat the same day gives no stats');

// Feed and pat can target a named pet that is not equipped (pet detail view).
let duo = companions.normalize(null);
duo.pets.owl = companions.blankPet('owl');
duo.pets.owl.hunger = 50;
let fed = companions.apply(duo, 'use', { item: 'royal_feed', pet: 'owl' }, { now: Date.parse('2026-12-10T04:00:00Z'), rng: () => 0.5 });
ok(fed.state.pets.owl.hunger === 80 && fed.state.pets[duo.equipped].hunger === 100, 'feeding a named pet feeds that pet, not the equipped one');
let patted = companions.apply(fed.state, 'pet', { pet: 'owl' }, { now: Date.parse('2026-12-10T04:00:00Z'), rng: () => 0.5 });
ok(patted.state.pets.owl.intimacy === 5 && patted.state.pets[patted.state.equipped].intimacy === 0, 'patting a named pet pats that pet, not the equipped one');

function settled(state, ctx, rng) {
  return companions.settle(companions.normalize(state), ctx, rng || (() => 0.99));
}
let win = companions.normalize(null);
win.pendingDouble = 0;
win.equipped = 'shiba';
win.pets.shiba = companions.blankPet('shiba');
let winR = settled(win, { won: true, mvp: false, evilWin: false, aura: 0, teamSizes: [] });
ok(winR.grant.coins === Math.round(100 * (1 + companions.coinPercent(win.equipped, 'young') / 100)), 'a win pays base 100 times the equipped young rate');
ok(winR.grant.exp === 60 && winR.state.pets[win.equipped].hunger === 90, 'a full pet gains 60 EXP and loses 10 hunger');

let hungry = companions.normalize(null);
hungry.pets.owl = companions.blankPet('owl');
hungry.equipped = 'owl';
hungry.pets.owl.hunger = 30;
let hungryR = settled(hungry, { won: false, mvp: false, evilWin: false, aura: 0, teamSizes: [] });
ok(hungryR.grant.exp === 17, 'hunger at 30% halves the 35 lose EXP, rounding down');

let loyal = companions.normalize(null);
loyal.equipped = 'shiba';
loyal.pets.shiba = companions.blankPet('shiba');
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

// New pets: bunny / hamster flat bonus, fairy crit, moonwolf aura.
let bunny = companions.normalize(null);
bunny.equipped = 'bunny';
bunny.pets.bunny = companions.blankPet('bunny');
let bunnyR = settled(bunny, { won: true, mvp: false, evilWin: false, aura: 0, teamSizes: [] }, () => 0.99);
ok(bunnyR.grant.flat === 30 && bunnyR.grant.notes.some(n => n === '月光守護 +30'), 'bunny moonlight guard pays a flat +30 every game');
let bunnyA = companions.normalize(null);
bunnyA.equipped = 'bunny';
bunnyA.pets.bunny = Object.assign(companions.blankPet('bunny'), { stage: 'awaken' });
let bunnyAR = settled(bunnyA, { won: true, mvp: false, evilWin: false, aura: 0, teamSizes: [] }, () => 0.99);
ok(bunnyAR.grant.flat === 45 && bunnyAR.grant.notes.some(n => n === '月光守護 +45'), 'awaken bunny pays +45 (x1.5 skill scale)');

let ham = companions.normalize(null);
ham.equipped = 'hamster';
ham.pets.hamster = companions.blankPet('hamster');
let hamR = settled(ham, { won: true, mvp: false, evilWin: false, aura: 0, teamSizes: [] }, () => 0.99);
ok(hamR.grant.flat === 30 && hamR.grant.notes.some(n => n === '蜜糖儲藏 +30'), 'hamster honey hoard pays a flat +30 every game');

let fairy = companions.normalize(null);
fairy.equipped = 'fairy';
fairy.pets.fairy = companions.blankPet('fairy');
let fairyR = settled(fairy, { won: true, mvp: false, evilWin: false, aura: 0, teamSizes: [] }, () => 0.0);
ok(fairyR.grant.coins === Math.round(100 * 1.25 * 1.4) && fairyR.grant.notes.some(n => n === '星光祝福 · 靈感暴擊 +40%'), 'fairy inspiration crit pays x1.4 on a lucky roll');
let fairyMiss = settled(fairy, { won: true, mvp: false, evilWin: false, aura: 0, teamSizes: [] }, () => 0.99);
ok(fairyMiss.grant.coins === 125 && !fairyMiss.grant.notes.some(n => n.indexOf('星光祝福') === 0), 'fairy pays the plain 25% rate when the crit misses');

let wolf = companions.normalize(null);
wolf.equipped = 'moonwolf';
wolf.pets.moonwolf = companions.blankPet('moonwolf');
let wolfR = settled(wolf, { won: true, mvp: false, evilWin: false, aura: 0, moonAura: 16, teamSizes: [] }, () => 0.99);
ok(wolfR.grant.coins === Math.round(100 * (1 + (20 + 16) / 100)) && wolfR.grant.notes.some(n => n === '銀月嚎叫 +16%'), 'moonwolf howl adds the team aura, capped at +16%');

let doubled = companions.normalize(null);
doubled.pendingDouble = 1;
doubled.equipped = 'shiba';
doubled.pets.shiba = companions.blankPet('shiba');
let dubR = settled(doubled, { won: true, mvp: false, evilWin: false, aura: 20, teamSizes: [] }, () => 0.99);
const rate = companions.coinPercent(doubled.equipped, 'young') + 20;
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

ok(companions.PETS.dragon.art === 'dragon' && companions.PETS.cat.name === '旺角招財貓' && companions.PETS.bunny.name === '月光玉兔' && companions.PETS.fairy.name === '星光仙子', 'the ten pets use the supplied names');
ok(Object.keys(companions.PETS).length === 10, 'there are ten pets and no extra characters');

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
  // Backfill at the db level (its own temp DATA_DIR, no server involved):
  // accounts registered before the +2000 bonus existed get it once, on
  // login / session load. Guests never get it.
  process.env.DATA_DIR = path.join('/tmp', 'av-backfill-' + Date.now());
  process.env.DATABASE_URL = '';
  const db = require('../db');
  await db.init();
  const old = await db.createGuest({ guestKey: 'bf-old-' + Date.now(), name: '舊會員' });
  await db.registerOrUpgrade(old, 'bfold1', 'pw1234');
  let oldEcon = await db.getEconomy(old.id);
  oldEcon.coins = 1100; oldEcon.regBonus = false;
  await db.saveEconomy(old.id, oldEcon);
  ok(await db.backfillRegistrationBonus(old.id) === true, 'an old registered member gets +2000 once on login');
  let oldAfter = await db.getEconomy(old.id);
  ok(oldAfter.coins === 3100 && oldAfter.regBonus === true, 'backfill pays 1100 + 2000 = 3100 and sets the flag');
  ok(await db.backfillRegistrationBonus(old.id) === false, 'a second login pays nothing');
  ok((await db.getEconomy(old.id)).coins === 3100, 'the backfill is not paid twice');
  const paid = await db.createGuest({ guestKey: 'bf-new-' + Date.now(), name: '新會員' });
  await db.registerOrUpgrade(paid, 'bfnew1', 'pw1234');
  await db.grantRegistrationBonus(paid.id);
  ok(await db.backfillRegistrationBonus(paid.id) === false, 'an account that already got the bonus gets nothing more');
  ok((await db.getEconomy(paid.id)).coins === 4500, 'a v142+ registration keeps 2500 + 2000 = 4500');
  const g = await db.createGuest({ guestKey: 'bf-guest-' + Date.now(), name: '訪客' });
  ok(await db.backfillRegistrationBonus(g.id) === false, 'a guest gets no backfill');
  ok((await db.getEconomy(g.id)).coins === 2500, 'a guest keeps the 2500 starter');
  const gl = await db.createGuest({ guestKey: 'bf-ggl-' + Date.now(), name: 'Google會員' });
  await db.linkGoogle(gl.id, 'google-sub-bf-' + Date.now(), 'bf@example.com');
  let glEcon = await db.getEconomy(gl.id);
  glEcon.coins = 800; glEcon.regBonus = false;
  await db.saveEconomy(gl.id, glEcon);
  ok(await db.backfillRegistrationBonus(gl.id) === true, 'an old Google-linked member gets +2000 once');
  ok((await db.getEconomy(gl.id)).coins === 2800, 'Google-linked backfill pays 800 + 2000 = 2800');
  const gm = await db.createGuest({ guestKey: 'bf-gm-' + Date.now(), name: 'GM' });
  await db.linkGoogle(gm.id, 'google-sub-gm-' + Date.now(), 'dickkai2209@gmail.com');
  ok(db.isGM(await db.getUser(gm.id)) === true, 'the Google-linked test account is the GM');
  let gmEcon = await db.getEconomy(gm.id);
  gmEcon.coins = 1100; gmEcon.regBonus = false;
  await db.saveEconomy(gm.id, gmEcon);
  ok(await db.backfillRegistrationBonus(gm.id) === true, 'the GM follows the same backfill rule');
  ok((await db.getEconomy(gm.id)).coins === 3100, 'GM stored balance gains +2000 too');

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
    ok(pet && ['shiba', 'blackcat', 'bunny', 'hamster'].includes(pet.pet.id) && Object.keys(pet.pet).sort().join() === 'id,level,rarity,stage', 'seat pet is only id, level, rarity, stage');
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
    ok(pull.ok && pull.pulls === 1 && pull.coins === 2500 - 500, 'server pull spends 500 and counts pity');
    // Starter is 2500: four more single pulls drain it to 0, then a sixth is refused.
    for (let i = 0; i < 4; i++) {
      const drain = await fetch(URL + '/api/companions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: JSON.stringify({ op: 'pull', count: 1 }) }).then(r => r.json());
      ok(drain.ok && drain.coins === 2000 - 500 * (i + 1), 'drain pull ' + (i + 2) + ' leaves ' + (2000 - 500 * (i + 1)));
    }
    const again = await fetch(URL + '/api/companions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth.token }, body: JSON.stringify({ op: 'pull', count: 1 }) }).then(r => r.json());
    ok(again.error, 'a sixth pull with 0 coins left is refused');

    // Registration bonus over HTTP: guest starts at 2500, first registration
    // pays +2000 for 4500 total, a later username change pays nothing.
    const regGuest = await fetch(URL + '/api/auth/guest', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ guestKey: 'regguest' + Date.now() }) }).then(r => r.json());
    const before = await fetch(URL + '/api/companions', { headers: { authorization: 'Bearer ' + regGuest.token } }).then(r => r.json());
    ok(before.coins === 2500, 'a fresh guest starts at 2500 coins');
    const reg1 = await fetch(URL + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + regGuest.token }, body: JSON.stringify({ username: 'regtest1', password: 'pw1234' }) }).then(r => r.json());
    ok(!reg1.error, 'first registration succeeds');
    const afterReg = await fetch(URL + '/api/companions', { headers: { authorization: 'Bearer ' + reg1.token } }).then(r => r.json());
    ok(afterReg.coins === 4500, 'first registration pays +2000 for 4500 total');
    const reg2 = await fetch(URL + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + reg1.token }, body: JSON.stringify({ username: 'regtest2', password: 'pw1234' }) }).then(r => r.json());
    ok(!reg2.error, 'a username change succeeds');
    const afterChange = await fetch(URL + '/api/companions', { headers: { authorization: 'Bearer ' + reg2.token } }).then(r => r.json());
    ok(afterChange.coins === 4500, 'a username change pays no second bonus');
    // Session restore and login must not pay the bonus a second time.
    const me = await fetch(URL + '/api/me', { headers: { authorization: 'Bearer ' + reg1.token } }).then(r => r.json());
    ok(!me.error && me.user, 'session restore works');
    const afterMe = await fetch(URL + '/api/companions', { headers: { authorization: 'Bearer ' + reg1.token } }).then(r => r.json());
    ok(afterMe.coins === 4500, 'session restore pays no second bonus');
    const login = await fetch(URL + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'regtest2', password: 'pw1234' }) }).then(r => r.json());
    ok(!login.error && login.token, 'login with the changed username works');
    const afterLogin = await fetch(URL + '/api/companions', { headers: { authorization: 'Bearer ' + login.token } }).then(r => r.json());
    ok(afterLogin.coins === 4500, 'login pays no second bonus');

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
    // Hatch result cards must resolve pet art through petSrc (data URIs
    // for the 4 new pets), not a hardcoded /img/pets/*.png — the new pets'
    // base PNGs were never pushed to the live server and 404 there.
    const uiSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'companions-ui.js'), 'utf8');
    assert(!uiSrc.includes('"/img/pets/${esc(m.art)}.png"'), 'hatch cards do not hardcode a PNG path');
    assert(uiSrc.includes('<img src="${esc(petSrc(m.art))}"'), 'hatch cards resolve art via petSrc');
    // Collection sorts by rarity (SSR, SR, R) and each cell shows its
    // rarity badge at the top-left.
    assert(uiSrc.includes('RARITY_RANK = { SSR: 0, SR: 1, R: 2 }'), 'collection sorts SSR first, then SR, then R');
    assert(uiSrc.includes('cell-rarity'), 'collection cells carry a top-left rarity badge');
    const cssSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'companions.css'), 'utf8');
    assert(cssSrc.includes('.collect .cell-rarity{position:absolute;top:4px;left:4px'), 'rarity badge is pinned to the cell top-left');
    console.log('companions room payload tests passed');
    finish(0);
  } catch (e) {
    console.error(e && e.stack || e);
    console.error(log.slice(-2000));
    finish(1);
  }
})();
