'use strict';

// In-game companions, gacha, and settlement. No real-money prices.
//
// Coin percent (the published arrow, plus the growth step):
//   幼年期 = 基礎
//   成長期 = 基礎 + 5
//   覺醒期 = 覺醒（箭嘴右邊嗰個數）
// 「覺醒期基礎金幣加成再 +8%」同箭嘴右邊重疊，唔會再加一次。
// 熊貓 15 → 20 → 28 剛好係 +5 然後去到公布嘅 28。
// 其他寵物嘅覺醒率跟箭嘴右邊，唔再用第三條公式。
// 技能 ×1.5 只喺覺醒期。貓頭鷹觸發率寫明 20% / 35%，唔再乘 1.5。
// 聖杯小龍 MVP 係 ×1.5；覺醒期技能再 ×1.5，所以係 ×2.25。
// 對局基礎金幣：勝 100、負 60。百分比先乘，固定技能金幣其後加，雙倍卡最後 ×2。
// 每局結算飽食度 −10，先至令「≤30% 經驗減半」會發生。

const PETS = {
  shiba: { id: 'shiba', name: '圓桌柴犬', rarity: 'R', goldBase: 8, goldAwake: 18, art: 'shiba', skill: '忠誠護衛', blurb: '完成 5 人滿編任務投票額外 +50 金幣（每局上限 2 次）。' },
  blackcat: { id: 'blackcat', name: '暗影黑貓', rarity: 'R', goldBase: 8, goldAwake: 18, art: 'blackcat', skill: '暗夜潛行', blurb: '紅方獲勝額外 +50 金幣，可發送「懷疑眼神」氣泡。' },
  owl: { id: 'owl', name: '預言貓頭鷹', rarity: 'SR', goldBase: 30, goldAwake: 50, art: 'owl', skill: '預言光環', blurb: '結算時有機會觸發靈感暴擊，本局金幣額外 +50%。' },
  panda: { id: 'panda', name: '騎士小熊貓', rarity: 'SR', goldBase: 15, goldAwake: 28, art: 'panda', skill: '團隊鼓舞', blurb: '同房每多 1 位攜帶夥伴的玩家，全場結算金幣額外 +10%（上限 +20%）。' },
  cat: { id: 'cat', name: '旺角招財貓', rarity: 'SSR', goldBase: 30, goldAwake: 50, art: 'cat', skill: '橫財就手', blurb: '每局結束掉 50–150 金幣，並有機會掉 30 顆鑽石。' },
  dragon: { id: 'dragon', name: '聖杯小龍', rarity: 'SSR', goldBase: 50, goldAwake: 120, art: 'dragon', skill: '聖杯加護', blurb: '獲得本局 MVP 時，金幣與寵物 EXP ×1.5，並解鎖金色發言邊框。' },
  bunny: { id: 'bunny', name: '月光玉兔', rarity: 'R', goldBase: 8, goldAwake: 18, art: 'bunny', skill: '月光守護', blurb: '月光灑落時，守護全隊：每局結束額外 +30 金幣。' },
  hamster: { id: 'hamster', name: '蜜糖倉鼠', rarity: 'R', goldBase: 8, goldAwake: 18, art: 'hamster', skill: '蜜糖儲藏', blurb: '腮幫子塞滿金幣：每局結束額外 +30 金幣。' },
  moonwolf: { id: 'moonwolf', name: '銀月小狼', rarity: 'SR', goldBase: 20, goldAwake: 35, art: 'moonwolf', skill: '銀月嚎叫', blurb: '月夜嚎叫鼓舞隊友：同房每多 1 位攜帶夥伴的玩家，全場結算金幣額外 +8%（上限 +16%）。' },
  fairy: { id: 'fairy', name: '星光仙子', rarity: 'SR', goldBase: 25, goldAwake: 45, art: 'fairy', skill: '星光祝福', blurb: '星光眷顧：結算時有機會觸發靈感暴擊，本局金幣額外 +40%。' },
};

const RARITY_OF = { R: ['shiba', 'blackcat', 'bunny', 'hamster'], SR: ['owl', 'panda', 'moonwolf', 'fairy'], SSR: ['cat', 'dragon'] };
const BUBBLES = ['懷疑眼神', '摸摸頭', '好飽', '加油', '守護你', '發財', '靈感'];
const CLOTHS = ['neon', 'camelot'];
const FRAMES = ['grail', 'cat_ear', 'merlin_hat', 'lady_bubble', 'sword_fx'];

const ITEMS = {
  royal_feed: { id: 'royal_feed', name: '皇室寵物飼料', cost: 100, currency: 'coins', kind: 'goods' },
  exp_potion: { id: 'exp_potion', name: '高濃經驗藥水', cost: 250, currency: 'coins', kind: 'goods', daily: 'potions', limit: 5 },
  double_gold: { id: 'double_gold', name: '雙倍金幣卡', cost: 300, currency: 'coins', kind: 'goods', daily: 'doubles', limit: 3 },
  veto_pack: { id: 'veto_pack', name: '迴避卡補充包', cost: 400, currency: 'coins', kind: 'veto', weekly: 'vetoPacks', limit: 3 },
  mvp_badge: { id: 'mvp_badge', name: 'MVP 榮耀徽章', cost: 150, currency: 'coins', kind: 'stack' },
  universal_shard: { id: 'universal_shard', name: '萬能覺醒碎片', cost: 50, currency: 'diamonds', kind: 'universal' },
  grail_frame: { id: 'grail_frame', name: '聖杯金輝頭像框', cost: 120, currency: 'diamonds', kind: 'frame', frame: 'grail' },
  cat_ear: { id: 'cat_ear', name: '招財貓耳掛件', cost: 80, currency: 'diamonds', kind: 'frame', frame: 'cat_ear' },
  merlin_hat: { id: 'merlin_hat', name: '梅林巫師帽掛件', cost: 80, currency: 'diamonds', kind: 'frame', frame: 'merlin_hat' },
  sword_fx: { id: 'sword_fx', name: '王者之劍投票特效', cost: 100, currency: 'diamonds', kind: 'frame', frame: 'sword_fx' },
  lady_bubble: { id: 'lady_bubble', name: '湖中仙女氣泡框', cost: 60, currency: 'diamonds', kind: 'frame', frame: 'lady_bubble' },
  neon_cloth: { id: 'neon_cloth', name: '無字版旺角霓虹夜色桌布', cost: 150, currency: 'diamonds', kind: 'cloth', cloth: 'neon' },
  camelot_cloth: { id: 'camelot_cloth', name: '卡美洛皇家金紋桌布', cost: 150, currency: 'diamonds', kind: 'cloth', cloth: 'camelot' },
  rename: { id: 'rename', name: '改名契約', cost: 100, currency: 'diamonds', kind: 'stack' },
  starter_pack: { id: 'starter_pack', name: '新手圓桌啟程包', cost: 180, currency: 'diamonds', kind: 'starter' },
};

const BASE_WIN = 100;
const BASE_LOSE = 60;

function clamp(n, a, b) {
  n = Math.round(Number(n) || 0);
  return Math.max(a, Math.min(b, n));
}
function clone(v) { return JSON.parse(JSON.stringify(v)); }

function expToNext(level) {
  level = clamp(level, 1, 40);
  if (level >= 40) return null;
  return 100 + (level - 1) * 40;
}

function grantExp(pet, amount) {
  amount = Math.max(0, Math.round(Number(amount) || 0));
  pet.exp = Math.max(0, Math.round(Number(pet.exp) || 0)) + amount;
  while (pet.level < 40) {
    const need = expToNext(pet.level);
    if (pet.exp < need) break;
    pet.exp -= need;
    pet.level += 1;
  }
  if (pet.level >= 40) pet.exp = 0;
  return pet;
}

// Evolution art: base form is {id}.png, Lv.20 growth is {id}-growth.png,
// Lv.40 awaken is {id}-awaken.png. Same mapping is used by the frontend.
function petArt(id, stage) {
  if (!PETS[id]) return id;
  if (stage === 'awaken') return id + '-awaken';
  if (stage === 'growth') return id + '-growth';
  return id;
}

function blankPet(id) {
  // Fresh pet: 0 EXP, 100% hunger, 0 intimacy. SR/SSR come only from draws.
  return { level: 1, exp: 0, hunger: 100, intimacy: 0, stage: 'young', shards: 0, frame: false, id: PETS[id] ? id : id };
}

function coinPercent(id, stage) {
  const pet = PETS[id];
  if (!pet) return 0;
  if (stage === 'awaken') return pet.goldAwake;
  if (stage === 'growth') return pet.goldBase + 5;
  return pet.goldBase;
}
function skillScale(stage) { return stage === 'awaken' ? 1.5 : 1; }

function hkStamp(now) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit' });
  const day = fmt.format(new Date(now || Date.now()));
  const [y, m, d] = day.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const week = Math.ceil((((dt - yearStart) / 86400000) + 1) / 7);
  return { day, week: dt.getUTCFullYear() + '-W' + String(week).padStart(2, '0') };
}

const STARTER_COINS = 2000;
const REGISTRATION_BONUS_COINS = 2000;
function starter() {
  // New account: 2000 coins, 100 diamonds, one random R pet. SR/SSR are
  // never granted here — they only come from the gacha. Registering the
  // account (username/password or first Google link) adds a one-time
  // +2000 coins via grantRegistrationBonus, for 4000 total.
  const rPets = RARITY_OF.R;
  const first = rPets[Math.floor(Math.random() * rPets.length) % rPets.length];
  return {
    coins: STARTER_COINS,
    diamonds: 100,
    pity: 0,
    pulls: 0,
    equipped: first,
    pets: {
      [first]: blankPet(first),
    },
    items: { feed: 8, potion: 0, double: 0, mvp_badge: 0, rename: 0 },
    universal: 0,
    cloths: { neon: true, camelot: true },
    frames: {},
    frame: '',
    daily: { day: '', pets: 0, potions: 0, doubles: 0, claimed: false },
    weekly: { week: '', vetoPacks: 0 },
    pendingDouble: 0,
    speechFrame: false,
    regBonus: false,
  };
}

// One-time +2000 coins when an account first registers. Idempotent: the
// regBonus flag survives normalize/save, so a later username change, a
// Google link after a username registration, or a repeat Google login
// can never grant it twice. Pure function over the economy state.
function grantRegistrationBonus(s) {
  if (s.regBonus) return { granted: false, state: s };
  s.coins = clamp((s.coins || 0) + REGISTRATION_BONUS_COINS, 0, 9999999);
  s.regBonus = true;
  return { granted: true, state: s };
}

function normalize(raw, gm) {
  if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { raw = null; } }
  if (!raw || typeof raw !== 'object' || !Object.keys(raw).length) {
    const st = starter();
    if (gm) for (const id of Object.keys(PETS)) if (!st.pets[id]) st.pets[id] = blankPet(id);
    return st;
  }
  const base = starter();
  const s = clone(raw);
  s.coins = clamp(s.coins == null ? base.coins : s.coins, 0, 9999999);
  s.diamonds = clamp(s.diamonds == null ? base.diamonds : s.diamonds, 0, 9999999);
  s.pity = clamp(s.pity || 0, 0, 100000);
  s.pulls = clamp(s.pulls || 0, 0, 1000000);
  s.universal = clamp(s.universal || 0, 0, 99999);
  s.pendingDouble = clamp(s.pendingDouble || 0, 0, 99);
  s.speechFrame = !!s.speechFrame;
  s.regBonus = !!s.regBonus;
  s.pets = s.pets && typeof s.pets === 'object' ? s.pets : {};
  for (const id of Object.keys(s.pets)) {
    if (!PETS[id]) { delete s.pets[id]; continue; }
    const p = s.pets[id] || {};
    const stage = p.stage === 'growth' || p.stage === 'awaken' ? p.stage : 'young';
    s.pets[id] = {
      level: clamp(p.level || 1, 1, 40),
      exp: clamp(p.exp || 0, 0, 100000),
      hunger: clamp(p.hunger == null ? 80 : p.hunger, 0, 100),
      intimacy: clamp(p.intimacy == null ? 40 : p.intimacy, 0, 100),
      stage,
      shards: clamp(p.shards || 0, 0, 99999),
      frame: !!p.frame || stage === 'awaken',
    };
  }
  // GM unlocks every pet: any catalog pet not yet owned is granted fresh
  // (Lv.1, 0 EXP, 100% hunger, 0 intimacy). Idempotent; persists on save.
  if (gm) for (const id of Object.keys(PETS)) if (!s.pets[id]) s.pets[id] = blankPet(id);
  s.equipped = PETS[s.equipped] && s.pets[s.equipped] ? s.equipped : (s.pets.owl ? 'owl' : (Object.keys(s.pets)[0] || null));
  if (!s.equipped) s.equipped = null;
  const items = s.items && typeof s.items === 'object' ? s.items : {};
  s.items = {
    feed: clamp(items.feed || 0, 0, 9999),
    potion: clamp(items.potion || 0, 0, 9999),
    double: clamp(items.double || 0, 0, 9999),
    mvp_badge: clamp(items.mvp_badge || 0, 0, 9999),
    rename: clamp(items.rename || 0, 0, 9999),
  };
  const cloths = s.cloths && typeof s.cloths === 'object' ? s.cloths : {};
  s.cloths = { neon: !!cloths.neon, camelot: !!cloths.camelot };
  const frames = s.frames && typeof s.frames === 'object' ? s.frames : {};
  s.frames = {};
  for (const id of FRAMES) s.frames[id] = !!frames[id];
  s.frame = FRAMES.includes(s.frame) && s.frames[s.frame] ? s.frame : '';
  const daily = s.daily && typeof s.daily === 'object' ? s.daily : {};
  s.daily = {
    day: typeof daily.day === 'string' ? daily.day : '',
    pets: clamp(daily.pets || 0, 0, 99),
    potions: clamp(daily.potions || 0, 0, 99),
    doubles: clamp(daily.doubles || 0, 0, 99),
    claimed: !!daily.claimed,
  };
  const weekly = s.weekly && typeof s.weekly === 'object' ? s.weekly : {};
  s.weekly = { week: typeof weekly.week === 'string' ? weekly.week : '', vetoPacks: clamp(weekly.vetoPacks || 0, 0, 99) };
  return s;
}

function touchPeriods(s, now) {
  const stamp = hkStamp(now);
  if (s.daily.day !== stamp.day) s.daily = { day: stamp.day, pets: 0, potions: 0, doubles: 0, claimed: false };
  if (s.weekly.week !== stamp.week) s.weekly = { week: stamp.week, vetoPacks: 0 };
  return stamp;
}

function choosePet(rarity, pick, rng) {
  const pool = RARITY_OF[rarity];
  if (typeof pick === 'function') {
    const want = pick();
    if (pool.includes(want)) return want;
  }
  // No scripted pick: draw uniformly from the rarity pool so every pet in
  // the published pool (both R, both SR, both SSR) can actually appear.
  const roll = typeof rng === 'function' ? rng() : Math.random();
  return pool[Math.floor(roll * pool.length) % pool.length];
}

function givePet(s, id) {
  if (s.pets[id]) {
    s.pets[id].shards += 10;
    return { duplicate: true, granted: false };
  }
  s.pets[id] = blankPet(id);
  return { duplicate: false, granted: true };
}

function undoPet(s, roll) {
  if (!roll || !s.pets[roll.pet]) return;
  if (roll.granted) delete s.pets[roll.pet];
  else s.pets[roll.pet].shards = Math.max(0, s.pets[roll.pet].shards - 10);
}
function undoItem(s, roll) {
  // The ten-pull guarantee replaces the last roll with an SR pet; an item
  // roll in that slot is taken back so it is not kept for free.
  if (!roll || !roll.item) return;
  if (roll.item === 'royal_feed') s.items.feed = Math.max(0, s.items.feed - roll.qty);
  else if (roll.item === 'exp_potion') s.items.potion = Math.max(0, s.items.potion - roll.qty);
  else if (roll.item === 'double_gold') s.items.double = Math.max(0, s.items.double - roll.qty);
  else if (roll.item === 'universal_shard') s.universal = Math.max(0, s.universal - roll.qty);
}

// The 17% "other items" slice of a single pull. Equal weights; veto packs
// are skipped while the player already holds 30 veto cards.
const ITEM_POOL = [
  { id: 'royal_feed', qty: 3 },
  { id: 'exp_potion', qty: 1 },
  { id: 'double_gold', qty: 1 },
  { id: 'veto_pack', qty: 1 },
  { id: 'universal_shard', qty: 3 },
];
function pickItem(rng, vetoFull) {
  const pool = ITEM_POOL.filter(it => !(vetoFull && it.id === 'veto_pack'));
  const roll = typeof rng === 'function' ? rng() : Math.random();
  return pool[Math.floor(roll * pool.length) % pool.length];
}
function giveItem(s, itemId, qty) {
  if (itemId === 'royal_feed') s.items.feed += qty;
  else if (itemId === 'exp_potion') s.items.potion += qty;
  else if (itemId === 'double_gold') s.items.double += qty;
  else if (itemId === 'universal_shard') s.universal += qty;
  // veto_pack is not stored here; the pull result carries vetoCard and the
  // server adds it to the account, same as buying a veto pack.
}

function rollOne(s, rng, pick, vetoFull) {
  const pityHit = s.pity + 1 >= 50;
  let rarity;
  const x = typeof rng === 'function' ? Number(rng()) : Math.random();
  if (pityHit) rarity = 'SSR';
  else if (x < 0.03) rarity = 'SSR';
  else if (x < 0.33) rarity = 'SR';
  else if (x < 0.83) rarity = 'R';
  else {
    const item = pickItem(rng, vetoFull);
    giveItem(s, item.id, item.qty);
    s.pity += 1;
    s.pulls += 1;
    return { item: item.id, qty: item.qty, rarity: 'ITEM', pity: false, guaranteed: false, duplicate: false, granted: true };
  }
  const pet = choosePet(rarity, pick, rng);
  const got = givePet(s, pet);
  if (rarity === 'SSR') s.pity = 0;
  else s.pity += 1;
  s.pulls += 1;
  return { pet, rarity, pity: pityHit, guaranteed: false, duplicate: got.duplicate, granted: got.granted };
}

function pull(s, count, rng, pick, vetoCards, gm) {
  const ten = count === 10;
  const cost = gm ? 0 : (ten ? 4500 : 500);
  if (!gm && s.coins < cost) return { error: ten ? '金幣不足，十連要 4,500' : '金幣不足，單抽要 500' };
  if (!gm) s.coins -= cost;
  const rolls = [];
  let vetoCount = vetoCards || 0;
  let vetoGranted = 0;
  for (let i = 0; i < (ten ? 10 : 1); i++) {
    const r = rollOne(s, rng, pick, vetoCount >= 30);
    if (r.item === 'veto_pack') { vetoCount += 1; vetoGranted += 1; }
    rolls.push(r);
  }
  if (ten && !rolls.some(r => r.rarity === 'SR' || r.rarity === 'SSR')) {
    const last = rolls[rolls.length - 1];
    if (last.item) {
      if (last.item === 'veto_pack') vetoGranted -= 1;
      else undoItem(s, last);
    }
    undoPet(s, last);
    const pet = choosePet('SR', null, rng);
    const got = givePet(s, pet);
    delete last.item;
    delete last.qty;
    last.pet = pet;
    last.rarity = 'SR';
    last.guaranteed = true;
    last.duplicate = got.duplicate;
    last.granted = got.granted;
  }
  const result = { rolls, cost };
  if (vetoGranted > 0) result.vetoCard = vetoGranted;
  return { state: s, result };
}

function spend(s, item, gm) {
  if (gm) return null; // GM never pays: coins and diamonds are unlimited.
  const bag = item.currency === 'diamonds' ? 'diamonds' : 'coins';
  if (s[bag] < item.cost) return item.currency === 'diamonds' ? '鑽石不足' : '金幣不足';
  s[bag] -= item.cost;
  return null;
}

function buy(s, itemId, ctx) {
  const item = ITEMS[itemId];
  if (!item) return { error: '沒有這件道具' };
  if (item.daily) {
    if ((s.daily[item.daily] || 0) >= item.limit) return { error: '今日已達上限' };
  }
  if (item.weekly && !ctx.gm) {
    if ((s.weekly[item.weekly] || 0) >= item.limit) return { error: '本週已達上限' };
  }
  if (item.kind === 'veto' && !ctx.gm && (ctx.vetoCards || 0) >= 30) return { error: '迴避卡已達 30 張上限' };
  if ((item.kind === 'cloth' && s.cloths[item.cloth]) || (item.kind === 'frame' && s.frames[item.frame])) return { error: '已經擁有' };
  const err = spend(s, item, ctx.gm);
  if (err) return { error: err };
  const result = { item: item.id };
  if (item.daily) s.daily[item.daily] += 1;
  if (item.weekly) s.weekly[item.weekly] += 1;
  if (item.id === 'royal_feed') s.items.feed += 1;
  else if (item.id === 'exp_potion') s.items.potion += 1;
  else if (item.id === 'double_gold') s.items.double += 1;
  else if (item.id === 'mvp_badge') s.items.mvp_badge += 1;
  else if (item.id === 'rename') s.items.rename += 1;
  else if (item.kind === 'universal') s.universal += 1;
  else if (item.kind === 'cloth') s.cloths[item.cloth] = true;
  else if (item.kind === 'frame') s.frames[item.frame] = true;
  else if (item.kind === 'starter') {
    // The starter pack never grants an SR: a random R pet instead, so SR/SSR
    // only come from draws.
    const pet = choosePet('R', null, ctx.rng);
    const got = givePet(s, pet);
    result.pet = pet;
    result.duplicate = got.duplicate;
  } else if (item.kind === 'veto') {
    result.vetoCard = ctx.gm ? 0 : 1;
    result.gmVeto = !!ctx.gm;
  }
  return { state: s, result };
}

function useItem(s, itemId, petId) {
  // Feed/potion target the named pet when owned, otherwise the equipped one.
  const pet = (petId && s.pets[petId]) || (s.equipped && s.pets[s.equipped]);
  if (itemId === 'royal_feed') {
    if (!pet) return { error: '先裝備一隻夥伴' };
    if (s.items.feed <= 0) return { error: '沒有飼料' };
    s.items.feed -= 1;
    pet.hunger = clamp(pet.hunger + 30, 0, 100);
    grantExp(pet, 50);
    return { state: s, result: { item: itemId } };
  }
  if (itemId === 'exp_potion') {
    if (!pet) return { error: '先裝備一隻夥伴' };
    if (s.items.potion <= 0) return { error: '沒有經驗藥水' };
    s.items.potion -= 1;
    grantExp(pet, 200);
    return { state: s, result: { item: itemId } };
  }
  if (itemId === 'double_gold') {
    if (s.items.double <= 0) return { error: '沒有雙倍金幣卡' };
    s.items.double -= 1;
    s.pendingDouble += 1;
    return { state: s, result: { item: itemId } };
  }
  return { error: '這件道具不能這樣用' };
}

function spendShards(pet, s, need) {
  const have = pet.shards + s.universal;
  if (have < need) return false;
  const fromPet = Math.min(pet.shards, need);
  pet.shards -= fromPet;
  s.universal -= (need - fromPet);
  return true;
}

function evolve(s, petId, gm) {
  const id = petId || s.equipped;
  const pet = id && s.pets[id];
  if (!pet) return { error: '未有這隻夥伴' };
  if (pet.stage === 'awaken') return { error: '已經覺醒' };
  if (pet.stage !== 'growth') {
    if (pet.level < 20 || pet.intimacy < 60) return { error: '未達到成長期（Lv.20、親密度 60%）' };
    if (!gm && s.coins < 500) return { error: '金幣不足' };
    if (!gm && pet.shards + s.universal < 10) return { error: '碎片不足' };
    if (!gm) { s.coins -= 500; spendShards(pet, s, 10); }
    pet.stage = 'growth';
    return { state: s, result: { pet: id, stage: 'growth', gmFree: !!gm } };
  }
  if (pet.level < 40 || pet.intimacy < 90) return { error: '未達到覺醒期（Lv.40、親密度 90%）' };
  if (!gm && s.coins < 2000) return { error: '金幣不足' };
  if (!gm && pet.shards + s.universal < 30) return { error: '碎片不足' };
  if (!gm) { s.coins -= 2000; spendShards(pet, s, 30); }
  pet.stage = 'awaken';
  pet.frame = true;
  return { state: s, result: { pet: id, stage: 'awaken', gmFree: !!gm } };
}

function stroke(s, petId) {
  const pet = (petId && s.pets[petId]) || (s.equipped && s.pets[s.equipped]);
  if (!pet) return { error: '先裝備一隻夥伴' };
  if (s.daily.pets >= 3) return { state: s, result: { rewarded: false } };
  s.daily.pets += 1;
  pet.intimacy = clamp(pet.intimacy + 5, 0, 100);
  grantExp(pet, 20);
  return { state: s, result: { rewarded: true } };
}

function claimDaily(s) {
  if (s.daily.claimed) return { error: '今日已領過補給包' };
  s.daily.claimed = true;
  s.coins += 50;
  s.items.feed += 1;
  return { state: s, result: { coins: 50, feed: 1 } };
}

function equip(s, petId) {
  if (petId === '' || petId == null) { s.equipped = null; return { state: s, result: { equipped: null } }; }
  if (!s.pets[petId]) return { error: '未有這隻夥伴' };
  s.equipped = petId;
  return { state: s, result: { equipped: petId } };
}

function apply(raw, op, body, ctx) {
  ctx = ctx || {};
  const s = normalize(raw, ctx.gm);
  touchPeriods(s, ctx.now || Date.now());
  body = body || {};
  let out;
  if (op === 'pull') out = pull(s, Number(body.count) === 10 ? 10 : 1, ctx.rng, ctx.pick, ctx.vetoCards, ctx.gm);
  else if (op === 'buy') out = buy(s, body.item, ctx);
  else if (op === 'use') out = useItem(s, body.item, body.pet);
  else if (op === 'evolve') out = evolve(s, body.pet, ctx.gm);
  else if (op === 'pet') out = stroke(s, body.pet);
  else if (op === 'claim') out = claimDaily(s);
  else if (op === 'equip') out = equip(s, body.pet);
  else if (op === 'frame') {
    const frame = String(body.frame || '');
    if (frame && !s.frames[frame]) return { error: '未有這個裝扮' };
    s.frame = frame;
    out = { state: s, result: { frame } };
  } else out = { error: '未知操作' };
  if (out.error) return { error: out.error };
  return { state: normalize(out.state, ctx.gm), result: out.result || {} };
}

function settle(raw, ctx, rng) {
  const s = normalize(raw);
  ctx = ctx || {};
  rng = typeof rng === 'function' ? rng : Math.random;
  const petId = s.equipped;
  const pet = petId && s.pets[petId];
  const stage = pet ? pet.stage : 'young';
  const scale = pet ? skillScale(stage) : 1;
  const won = !!ctx.won;
  let coins = won ? BASE_WIN : BASE_LOSE;
  const rate = (pet ? coinPercent(petId, stage) : 0) + clamp(ctx.aura || 0, 0, 20) + clamp(ctx.moonAura || 0, 0, 16);
  coins = Math.round(coins * (1 + rate / 100));
  const notes = [];
  if (petId === 'owl' && pet) {
    const chance = stage === 'awaken' ? 0.35 : 0.20;
    if (rng() < chance) {
      coins = Math.round(coins * 1.5);
      notes.push('靈感暴擊 +50%');
    }
  }
  if (petId === 'fairy' && pet) {
    // 星光祝福：同貓頭鷹一樣觸發率（20%／35%），唔再乘 1.5；加成 +40%。
    const chance = stage === 'awaken' ? 0.35 : 0.20;
    if (rng() < chance) {
      coins = Math.round(coins * 1.4);
      notes.push('星光祝福 · 靈感暴擊 +40%');
    }
  }
  let flat = 0;
  let packet = 0;
  let diamonds = 0;
  if (petId === 'shiba' && pet) {
    const hits = Math.min(2, (ctx.teamSizes || []).filter(n => n === 5).length);
    if (hits) {
      const bonus = Math.round(50 * hits * scale);
      flat += bonus;
      notes.push('忠誠護衛 +' + bonus);
    }
  }
  if (petId === 'blackcat' && pet && ctx.evilWin) {
    const bonus = Math.round(50 * scale);
    flat += bonus;
    notes.push('暗夜潛行 +' + bonus);
  }
  if (petId === 'bunny' && pet) {
    // 月光守護：每局結束額外 +30 金幣（覺醒期技能 ×1.5）。
    const bonus = Math.round(30 * scale);
    flat += bonus;
    notes.push('月光守護 +' + bonus);
  }
  if (petId === 'hamster' && pet) {
    // 蜜糖儲藏：每局結束額外 +30 金幣（覺醒期技能 ×1.5）。
    const bonus = Math.round(30 * scale);
    flat += bonus;
    notes.push('蜜糖儲藏 +' + bonus);
  }
  if (petId === 'cat' && pet) {
    packet = 50 + Math.floor(rng() * 101);
    packet = Math.round(packet * scale);
    flat += packet;
    const chance = 0.05 * scale;
    if (rng() < chance) diamonds += 30;
    notes.push('橫財就手 +' + packet + (diamonds ? ' · 30 鑽石' : ''));
  }
  if (ctx.aura) notes.push('團隊鼓舞 +' + clamp(ctx.aura, 0, 20) + '%');
  if (ctx.moonAura) notes.push('銀月嚎叫 +' + clamp(ctx.moonAura, 0, 16) + '%');
  coins += flat;
  let exp = 0;
  if (pet) {
    exp = won ? 60 : 35;
    if (pet.hunger <= 30) exp = Math.floor(exp / 2);
    if (petId === 'dragon' && ctx.mvp) {
      const mult = 1.5 * scale;
      coins = Math.round(coins * mult);
      exp = Math.round(exp * mult);
      s.speechFrame = true;
      notes.push('聖杯加護 ×' + mult);
    }
    pet.hunger = clamp(pet.hunger - 10, 0, 100);
    grantExp(pet, exp);
  }
  if (s.pendingDouble > 0) {
    s.pendingDouble -= 1;
    coins *= 2;
    notes.push('雙倍金幣卡 ×2');
  }
  s.coins += coins;
  s.diamonds += diamonds;
  return {
    state: normalize(s),
    grant: publicGrant({ coins, exp, diamonds, notes, flat, packet }),
  };
}

function publicPet(pet) {
  if (!pet || !PETS[pet.id]) return null;
  const stage = pet.stage === 'growth' || pet.stage === 'awaken' ? pet.stage : 'young';
  return { id: pet.id, level: clamp(pet.level || 1, 1, 40), stage, rarity: PETS[pet.id].rarity };
}

function publicPetFromState(state) {
  const s = state && state.pets ? state : null;
  if (!s || !s.equipped || !s.pets[s.equipped]) return null;
  return publicPet(Object.assign({ id: s.equipped }, s.pets[s.equipped]));
}

function publicBubble(text) {
  const t = String(text || '').trim();
  return BUBBLES.includes(t) ? t : null;
}

function publicRoomSlice(room) {
  room = room || {};
  const voice = room.settings && (room.settings.voice === 'open' || room.settings.voice === 'hand' || room.settings.voice === 'turn')
    ? room.settings.voice : 'turn';
  const cloth = room.settings && CLOTHS.includes(room.settings.cloth) ? room.settings.cloth : '';
  const bubbles = [];
  for (const b of room.bubbles || []) {
    const text = publicBubble(b && b.text);
    if (!text) continue;
    bubbles.push({ id: String((b && b.id) || '').slice(0, 16), text });
  }
  return {
    locked: !!room.pin,
    cloth,
    voice,
    bubbles: bubbles.slice(-6),
    hands: Object.keys(room.hands || {}).slice(0, 12),
    voiceGrant: room.voiceGrant ? String(room.voiceGrant).slice(0, 16) : null,
  };
}

function publicGrant(grant) {
  grant = grant || {};
  const notes = [];
  for (const n of grant.notes || []) {
    const text = String(n || '');
    if (!text || /梅林|派西維爾|刺客|莫甘娜|莫德雷德|奧伯倫|忠臣|蘭斯洛特|牧師|術士|不忠|搗蛋|騙子|好人|壞人|藍方|紅方|vote|ballot|quest/i.test(text)) continue;
    notes.push(text.slice(0, 40));
  }
  return {
    coins: clamp(grant.coins || 0, 0, 9999999),
    exp: clamp(grant.exp || 0, 0, 999999),
    diamonds: clamp(grant.diamonds || 0, 0, 999999),
    notes,
    flat: clamp(grant.flat || 0, 0, 999999),
    packet: clamp(grant.packet || 0, 0, 9999),
  };
}

function clientView(raw, gm) {
  const s = normalize(raw, gm);
  return {
    gm: !!gm,
    coins: s.coins,
    diamonds: s.diamonds,
    pity: s.pity,
    pulls: s.pulls,
    equipped: s.equipped,
    pets: s.pets,
    items: s.items,
    universal: s.universal,
    cloths: s.cloths,
    frames: s.frames,
    frame: s.frame,
    daily: s.daily,
    weekly: s.weekly,
    pendingDouble: s.pendingDouble,
    speechFrame: s.speechFrame,
    catalog: {
      pets: Object.values(PETS).map(p => ({ id: p.id, name: p.name, rarity: p.rarity, art: p.art, skill: p.skill, blurb: p.blurb, goldBase: p.goldBase, goldAwake: p.goldAwake })),
      items: Object.values(ITEMS),
      bubbles: BUBBLES.slice(),
    },
  };
}

function ownsCloth(raw, cloth) {
  const s = normalize(raw);
  return !!(CLOTHS.includes(cloth) && s.cloths[cloth]);
}

module.exports = {
  PETS, ITEMS, BUBBLES, CLOTHS, FRAMES, BASE_WIN, BASE_LOSE,
  expToNext, grantExp, blankPet, coinPercent, skillScale, hkStamp, petArt,
  normalize, apply, settle, starter, grantRegistrationBonus, STARTER_COINS, REGISTRATION_BONUS_COINS,
  publicPet, publicPetFromState, publicBubble, publicRoomSlice, publicGrant, clientView, ownsCloth,
};
