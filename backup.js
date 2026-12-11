'use strict';

// Account backup / restore （恢復或備份數據）.
//
// A backup is a JSON snapshot of one account's restorable state: profile
// cosmetics, economy (coins, diamonds, veto cards), pets, backpack items
// and owned cosmetics. Game history and stats are server-side append-only
// records: they are listed in the file for reference only and are never
// restored. Support entitlements (webhook-granted benefits / frames) are
// never in a backup either.
//
// Security rules (enforced here, server-side, never trusting the client):
// - Nothing credential-like is ever exported or accepted: no password hash,
//   token, Google id, email, or GM flag. GM status is derived only from
//   GM_EMAIL / GM_USER_ID plus a verified Google identity (see db.isGM),
//   so importing a file can never make an account a GM.
// - Every pet id must be one of the 10 catalog pets; level is 1-40,
//   intimacy 0-100, and the evolution stage must be consistent with the
//   level / intimacy that unlocks it in-game (growth needs Lv.20 + 60%,
//   awaken needs Lv.40 + 90%), so a forged file cannot grant an evolved pet.
// - Coins / diamonds / item counts must be finite non-negative integers.
// - Unknown fields are stripped and never written.
// - Import only ever touches the authenticated user's own account (the
//   endpoint passes req.user.id); a file cannot name another user.
// - Daily / weekly counters are never restored (they would re-open daily
//   claims), and regBonus is never restored from a file at all: it stays
//   whatever the account already has (a file saying true must not grant
//   the one-time +2000 to an unregistered account, and a file saying
//   false must not reset it).
// - GM coins / diamonds are a runtime exemption, not a stored number:
//   a GM backup stores the account's real stored balances, never ∞.

const companions = require('./companions');
const { PETS, FRAMES, ITEMS, expToNext } = companions;

const BACKUP_APP = 'avalon-roundtable';
const BACKUP_KIND = 'account-backup';
const BACKUP_VERSION = 1;

// Keys that must never appear anywhere in a backup file. Their presence
// means the file was hand-edited or forged: the whole import is rejected.
const FORBIDDEN = new Set([
  'password_hash', 'password', 'token', 'tokens', 'session', 'sessions',
  'google_sub', 'googleid', 'google_id', 'gm', 'isgm', 'admin',
  'email', 'guest_key', 'pub_id', 'support_benefits', 'support_frames',
]);

const ITEM_KEYS = ['feed', 'potion', 'double', 'mvp_badge', 'rename'];
const CLOTH_KEYS = ['neon', 'camelot'];

function isPlain(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function isInt(v) { return Number.isInteger(v); }
function fail(msg) { return { ok: false, error: msg }; }

function findForbidden(v, path) {
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) { const f = findForbidden(v[i], path + '[' + i + ']'); if (f) return f; }
    return null;
  }
  if (!isPlain(v)) return null;
  for (const k of Object.keys(v)) {
    if (FORBIDDEN.has(String(k).toLowerCase())) return path + k;
    const f = findForbidden(v[k], path + k + '.');
    if (f) return f;
  }
  return null;
}

function cleanPet(id, raw) {
  if (!isPlain(raw)) return fail('寵物「' + (PETS[id] ? PETS[id].name : id) + '」資料唔啱');
  const name = PETS[id].name;
  if (!isInt(raw.level) || raw.level < 1 || raw.level > 40) return fail('寵物「' + name + '」等級必須係 1 至 40');
  if (!isInt(raw.exp) || raw.exp < 0 || raw.exp > 100000) return fail('寵物「' + name + '」經驗值唔啱');
  const need = expToNext(raw.level);
  if (need === null) {
    if (raw.exp !== 0) return fail('寵物「' + name + '」滿級經驗值必須係 0');
  } else if (raw.exp >= need) {
    return fail('寵物「' + name + '」經驗值超出呢一級嘅上限');
  }
  if (!isInt(raw.hunger) || raw.hunger < 0 || raw.hunger > 100) return fail('寵物「' + name + '」飽食度必須係 0 至 100');
  if (!isInt(raw.intimacy) || raw.intimacy < 0 || raw.intimacy > 100) return fail('寵物「' + name + '」親密度必須係 0 至 100');
  const stage = raw.stage == null ? 'young' : raw.stage;
  if (stage !== 'young' && stage !== 'growth' && stage !== 'awaken') return fail('寵物「' + name + '」階段唔啱');
  if (stage === 'growth' && (raw.level < 20 || raw.intimacy < 60)) return fail('寵物「' + name + '」成長期需要 Lv.20 同親密度 60%');
  if (stage === 'awaken' && (raw.level < 40 || raw.intimacy < 90)) return fail('寵物「' + name + '」覺醒期需要 Lv.40 同親密度 90%');
  if (!isInt(raw.shards) || raw.shards < 0 || raw.shards > 99999) return fail('寵物「' + name + '」碎片數量唔啱');
  return {
    ok: true,
    pet: {
      level: raw.level, exp: raw.exp, hunger: raw.hunger, intimacy: raw.intimacy,
      stage, shards: raw.shards, frame: stage === 'awaken',
    },
  };
}

function cleanEconomy(raw) {
  if (!isPlain(raw)) return fail('備份檔經濟數據唔啱');
  const out = {};
  const ints = [
    ['coins', 0, 9999999, '金幣'], ['diamonds', 0, 9999999, '鑽石'],
    ['vetoCards', 0, 30, '迴避卡'], ['pity', 0, 100000, '保底'],
    ['pulls', 0, 1000000, '抽蛋次數'], ['universal', 0, 99999, '萬能碎片'],
  ];
  for (const [k, lo, hi, label] of ints) {
    if (raw[k] == null) continue;
    if (!isInt(raw[k]) || raw[k] < lo || raw[k] > hi) return fail(label + '必須係 ' + lo + ' 至 ' + hi + ' 嘅整數');
    out[k] = raw[k];
  }
  if (raw.equipped !== undefined && raw.equipped !== null) {
    if (typeof raw.equipped !== 'string' || !PETS[raw.equipped]) return fail('出戰夥伴唔係圖鑑入面嘅寵物');
    out.equipped = raw.equipped;
  } else if (raw.equipped === null) {
    out.equipped = null;
  }
  if (raw.pets !== undefined) {
    if (!isPlain(raw.pets)) return fail('寵物資料唔啱');
    const pets = {};
    for (const id of Object.keys(raw.pets)) {
      if (!PETS[id]) return fail('寵物「' + id + '」唔係圖鑑入面嘅寵物');
      const r = cleanPet(id, raw.pets[id]);
      if (!r.ok) return r;
      pets[id] = r.pet;
    }
    out.pets = pets;
  }
  if (raw.items !== undefined) {
    if (!isPlain(raw.items)) return fail('背包資料唔啱');
    const items = {};
    for (const k of Object.keys(raw.items)) {
      if (!ITEM_KEYS.includes(k)) return fail('背包道具「' + k + '」唔係商城入面嘅道具');
      if (raw.items[k] == null) continue;
      if (!isInt(raw.items[k]) || raw.items[k] < 0 || raw.items[k] > 9999) return fail('背包道具數量唔啱');
      items[k] = raw.items[k];
    }
    out.items = items;
  }
  if (raw.cloths !== undefined) {
    if (!isPlain(raw.cloths)) return fail('桌布資料唔啱');
    const cloths = {};
    for (const k of Object.keys(raw.cloths)) {
      if (!CLOTH_KEYS.includes(k)) return fail('桌布「' + k + '」唔係商城入面嘅桌布');
      cloths[k] = !!raw.cloths[k];
    }
    out.cloths = cloths;
  }
  if (raw.frames !== undefined) {
    if (!isPlain(raw.frames)) return fail('頭像框資料唔啱');
    const frames = {};
    for (const k of Object.keys(raw.frames)) {
      if (!FRAMES.includes(k)) return fail('頭像框「' + k + '」唔係商城入面嘅頭像框');
      frames[k] = !!raw.frames[k];
    }
    out.frames = frames;
  }
  if (raw.frame !== undefined) {
    if (typeof raw.frame !== 'string' || (raw.frame !== '' && !FRAMES.includes(raw.frame))) return fail('裝備緊嘅頭像框唔啱');
    out.frame = raw.frame;
  }
  if (raw.speechFrame !== undefined) out.speechFrame = !!raw.speechFrame;
  if (raw.regBonus !== undefined) out.regBonus = !!raw.regBonus;
  return { ok: true, economy: out };
}

function cleanProfile(raw) {
  if (!isPlain(raw)) return fail('備份檔檔案資料唔啱');
  const out = {};
  if (raw.name !== undefined) {
    if (typeof raw.name !== 'string' || raw.name.length > 50) return fail('暱稱唔啱');
    out.name = raw.name;
  }
  for (const k of ['avatar', 'bg', 'fx', 'pendant']) {
    if (raw[k] !== undefined) {
      if (typeof raw[k] !== 'string' || raw[k].length > 40) return fail('檔案資料唔啱');
      out[k] = raw[k];
    }
  }
  if (raw.skins !== undefined) {
    if (!isPlain(raw.skins)) return fail('皮膚資料唔啱');
    const skins = {};
    for (const k of Object.keys(raw.skins)) {
      if (k.length > 40) return fail('皮膚資料唔啱');
      const v = raw.skins[k];
      if (typeof v === 'boolean') skins[k] = v;
      else if (typeof v === 'string' && v.length <= 40) skins[k] = v;
      else return fail('皮膚資料唔啱');
    }
    if (skins._shiny !== undefined && typeof skins._shiny !== 'boolean') return fail('皮膚資料唔啱');
    if (skins._cardback !== undefined && typeof skins._cardback !== 'string') return fail('皮膚資料唔啱');
    out.skins = skins;
  }
  return { ok: true, profile: out };
}

// Validate a parsed backup document. Returns { ok: true, data } where data
// holds only the fields that may be applied (unknown fields stripped), or
// { ok: false, error } with a user-facing reason. Nothing is written here.
function validateImport(doc) {
  if (!isPlain(doc)) return fail('備份檔格式唔啱');
  if (doc.kind !== BACKUP_KIND) return fail('呢個唔係阿瓦隆帳號備份檔');
  if (doc.version !== BACKUP_VERSION) {
    return fail(typeof doc.version === 'number' && doc.version > BACKUP_VERSION
      ? '備份檔版本太新，請更新遊戲先還原'
      : '備份檔版本太舊，唔支援還原');
  }
  if (doc.app !== undefined && doc.app !== BACKUP_APP) return fail('呢個唔係阿瓦隆帳號備份檔');
  const bad = findForbidden(doc, '');
  if (bad) return fail('備份檔含有不允許的欄位（' + bad + '），已拒絕還原');
  const data = { profile: null, economy: null };
  if (doc.profile !== undefined) {
    const r = cleanProfile(doc.profile);
    if (!r.ok) return r;
    data.profile = r.profile;
  }
  if (doc.economy !== undefined) {
    const r = cleanEconomy(doc.economy);
    if (!r.ok) return r;
    data.economy = r.economy;
  }
  if (!data.profile && !data.economy) return fail('備份檔入面冇可以還原嘅資料');
  if (data.economy && data.economy.equipped && data.economy.pets && !data.economy.pets[data.economy.equipped]) {
    return fail('出戰夥伴唔係備份入面擁有嘅寵物');
  }
  return { ok: true, data };
}

// Merge an imported (partial) economy over the current one: fields present
// in the file replace the current value, missing fields keep the current
// value, daily / weekly counters always keep the current value, and
// regBonus is never restored from a file: it is a one-time account event,
// not restorable state. Restoring someone else's backup must not mark
// this account as having claimed the bonus (which would silently drop
// the +2000 on a real registration), and restoring your own backup must
// never reset it. normalize(cur) already keeps the current value.
function mergeEconomy(cur, partial, gm) {
  const next = companions.normalize(cur, gm);
  if (!partial) return next;
  for (const k of ['coins', 'diamonds', 'pity', 'pulls', 'universal']) {
    if (Number.isInteger(partial[k])) next[k] = partial[k];
  }
  if (typeof partial.speechFrame === 'boolean') next.speechFrame = partial.speechFrame;
  if (partial.pets) next.pets = partial.pets;
  if (partial.items) next.items = partial.items;
  if (partial.cloths) next.cloths = partial.cloths;
  if (partial.frames) next.frames = partial.frames;
  if (typeof partial.frame === 'string') next.frame = partial.frame;
  if ('equipped' in partial) next.equipped = partial.equipped;
  return companions.normalize(next, gm);
}

// Build the export document for one account. Coins / diamonds are the
// account's real stored balances (a GM's unlimited balances are a runtime
// exemption and are never written as a huge number).
function buildExport({ user, econ, vetoCards, stats, gm }) {
  const e = companions.normalize(econ, !!gm);
  const pets = {};
  for (const id of Object.keys(PETS)) {
    const p = e.pets && e.pets[id];
    if (!p) continue;
    pets[id] = {
      level: p.level, exp: p.exp, hunger: p.hunger, intimacy: p.intimacy,
      stage: p.stage, shards: p.shards, frame: !!p.frame,
    };
  }
  let skins = {};
  if (user.skins) {
    if (typeof user.skins === 'string') { try { skins = JSON.parse(user.skins) || {}; } catch (err) { skins = {}; } }
    else if (isPlain(user.skins)) skins = user.skins;
  }
  return {
    app: BACKUP_APP,
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    profile: {
      name: user.name || '',
      avatar: user.avatar || 'fox',
      bg: user.bg || '#f3d9a4',
      fx: user.fx || 'spot',
      pendant: user.pendant || 'none',
      skins,
    },
    economy: {
      coins: e.coins,
      diamonds: e.diamonds,
      vetoCards: Math.max(0, Math.min(30, Math.round(Number(vetoCards) || 0))),
      pity: e.pity,
      pulls: e.pulls,
      equipped: e.equipped || null,
      pets,
      items: { ...e.items },
      universal: e.universal,
      cloths: { ...e.cloths },
      frames: { ...e.frames },
      frame: e.frame || '',
      speechFrame: !!e.speechFrame,
      regBonus: !!e.regBonus,
    },
    // Reference only: game history is append-only on the server and is
    // never written back by a restore.
    stats: {
      played: Math.max(0, Math.round(Number(stats && stats.played) || 0)),
      won: Math.max(0, Math.round(Number(stats && stats.won) || 0)),
      mvp: Math.max(0, Math.round(Number(stats && stats.mvp) || 0)),
    },
  };
}

function clothName(id) {
  const item = ITEMS[id === 'neon' ? 'neon_cloth' : 'camelot_cloth'];
  return item ? item.name : id;
}
function frameName(id) {
  const map = { grail: 'grail_frame', cat_ear: 'cat_ear', merlin_hat: 'merlin_hat', sword_fx: 'sword_fx', lady_bubble: 'lady_bubble' };
  const item = ITEMS[map[id]];
  return item ? item.name : id;
}

// Human-readable summary of what a restore will apply. Built from the
// merged economy (what will actually be written), not the raw file, so the
// equipped-pet fallback and frame-ownership rules are already reflected.
function summarize({ name, avatar, pendant, econ, vetoCards, gm, stats }) {
  const e = econ;
  const pets = Object.keys(PETS)
    .filter(id => e.pets && e.pets[id])
    .map(id => ({ id, name: PETS[id].name, level: e.pets[id].level, stage: e.pets[id].stage }));
  const eq = e.equipped && e.pets && e.pets[e.equipped]
    ? { id: e.equipped, name: PETS[e.equipped].name } : null;
  return {
    name: name || '',
    avatar: avatar || 'fox',
    pendant: pendant || 'none',
    coins: e.coins,
    diamonds: e.diamonds,
    vetoCards: Math.max(0, Math.min(30, Math.round(Number(vetoCards) || 0))),
    gm: !!gm,
    pets,
    equipped: eq,
    items: {
      feed: e.items.feed, potion: e.items.potion, double: e.items.double,
      mvp_badge: e.items.mvp_badge, rename: e.items.rename, universal: e.universal,
    },
    cloths: Object.keys(e.cloths || {}).filter(k => e.cloths[k]).map(id => ({ id, name: clothName(id) })),
    frames: FRAMES.filter(k => e.frames && e.frames[k]).map(id => ({ id, name: frameName(id) })),
    frame: e.frame || '',
    stats: {
      played: Math.max(0, Math.round(Number(stats && stats.played) || 0)),
      won: Math.max(0, Math.round(Number(stats && stats.won) || 0)),
      mvp: Math.max(0, Math.round(Number(stats && stats.mvp) || 0)),
    },
  };
}

module.exports = { BACKUP_APP, BACKUP_KIND, BACKUP_VERSION, buildExport, validateImport, mergeEconomy, summarize };
