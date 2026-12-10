const crypto = require('crypto');
'use strict';
const TEAM_SIZES = {
  5: [2, 3, 2, 3, 3], 6: [2, 3, 4, 3, 4], 7: [2, 3, 3, 4, 4],
  8: [3, 4, 4, 5, 5], 9: [3, 4, 4, 5, 5], 10: [3, 4, 4, 5, 5],
  11: [3, 4, 4, 5, 5], 12: [3, 4, 5, 5, 5],
};
const EVIL_COUNT = { 5: 2, 6: 2, 7: 3, 8: 3, 9: 3, 10: 4, 11: 4, 12: 5 };
const ROLE_SIDE = {
  merlin: 'good', percival: 'good', servant: 'good', unfaithful: 'good', lancelot_good: 'good', sorcerer_good: 'good', pastor: 'good', troublemaker: 'good',
  assassin: 'evil', morgana: 'evil', mordred: 'evil', oberon: 'evil', minion: 'evil', lancelot_evil: 'evil', sorcerer_evil: 'evil', liar: 'evil',
};
const ROLE_NAME = {
  merlin: '梅林', percival: '派西維爾', servant: '亞瑟的忠臣', unfaithful: '不忠僕從', lancelot_good: '蘭斯洛特（正）', sorcerer_good: '術士', pastor: '牧師', troublemaker: '搗蛋鬼',
  assassin: '刺客', morgana: '莫甘娜', mordred: '莫德雷德', oberon: '奧伯倫', minion: '莫德雷德的爪牙', lancelot_evil: '蘭斯洛特（邪）', sorcerer_evil: '術士', liar: '騙子',
};
// Fixed 10-player 牧師 board. There is no separate 刺客; 莫甘娜 keeps the knife.
const PASTOR_PRESET = {
  good: ['merlin', 'pastor', 'percival', 'troublemaker', 'servant', 'servant'],
  evil: ['mordred', 'morgana', 'liar', 'oberon'],
};
// Fixed 不忠僕從版 lineups. 9 and 10 only.
const UNFAITHFUL_PRESETS = {
  9: { good: ['merlin', 'percival', 'servant', 'servant', 'servant', 'unfaithful'], evil: ['mordred', 'morgana', 'assassin'] },
  10: { good: ['merlin', 'percival', 'servant', 'servant', 'servant', 'unfaithful'], evil: ['mordred', 'morgana', 'assassin', 'oberon'] },
};
const PRESETS = {
  5:  { good: ['merlin', 'percival', 'servant'], evil: ['morgana', 'assassin'] },
  6:  { good: ['merlin', 'percival', 'servant', 'servant'], evil: ['morgana', 'assassin'] },
  7:  { good: ['merlin', 'percival', 'servant', 'servant'], evil: ['morgana', 'assassin', 'minion'] },
  8:  { good: ['merlin', 'percival', 'servant', 'servant', 'servant'], evil: ['morgana', 'assassin', 'minion'] },
  9:  { good: ['merlin', 'percival', 'servant', 'servant', 'servant', 'servant'], evil: ['morgana', 'assassin', 'minion'] },
  10: { good: ['merlin', 'percival', 'servant', 'servant', 'servant', 'servant'], evil: ['mordred', 'morgana', 'assassin', 'oberon'] },
  11: { good: ['merlin', 'percival', 'lancelot_good', 'servant', 'servant', 'servant', 'servant'], evil: ['mordred', 'morgana', 'assassin', 'lancelot_evil'] },
  12: { good: ['merlin', 'percival', 'lancelot_good', 'servant', 'servant', 'servant', 'servant'], evil: ['mordred', 'morgana', 'assassin', 'lancelot_evil', 'oberon'] },
};

function defaultSettings(n) {
  return { board: 'standard', lady: n >= 8, excalibur: false, lancelot: n >= 11, veto: false, mic: false, advanced: false,
    percival: true, morgana: true, mordred: n >= 10, oberon: n >= 10 };
}

function boardOf(settings) {
  if (settings && settings.board === 'sorcerer') return 'sorcerer';
  if (settings && settings.board === 'unfaithful') return 'unfaithful';
  if (settings && settings.board === 'pastor') return 'pastor';
  return 'standard';
}

function isSorcerer(role) {
  return role === 'sorcerer_good' || role === 'sorcerer_evil';
}

// Each seated player faces the table centre. Seat 1 is index 0 at the top and
// seats increase clockwise, so that player's right hand points screen-left,
// toward the previous physical seat (seat 10 when there are 10 seats). The
// same inward-facing right hand is counterclockwise for every seat. Speaking
// starts at the first occupied seat in that direction and continues through
// the occupied seats, leader last, each seat at most once.
const SPEAK_MS = 90 * 1000;
function speakOrder(n, leaderIndex, present) {
  const order = [];
  for (let step = 1; step <= n; step++) {
    const idx = (leaderIndex - (step % n) + n) % n;
    if (present && !present[idx]) continue;
    order.push(idx);
  }
  return order;
}

function presetRoles(n, settings = {}) {
  if (boardOf(settings) === 'pastor') {
    if (n !== 10) return { good: [], evil: [], overflow: true, pastorFit: 'count' };
    return { good: PASTOR_PRESET.good.slice(), evil: PASTOR_PRESET.evil.slice(), overflow: false, morganaAssassin: true };
  }
  if (settings.board === 'unfaithful') {
    const fixed = UNFAITHFUL_PRESETS[n];
    if (!fixed) return { good: [], evil: [], overflow: true };
    return { good: fixed.good.slice(), evil: fixed.evil.slice(), overflow: false };
  }
  let p = PRESETS[n] || PRESETS[8];
  let good = p.good.slice(), evil = p.evil.slice();
  if (n >= 11 && settings.lancelot === false) {
    good = good.map(r => r === 'lancelot_good' ? 'servant' : r);
    evil = evil.map(r => r === 'lancelot_evil' ? 'minion' : r);
  }
  if (settings.advanced) {
    // rebuild from toggles, keeping merlin+assassin, fill servants/minions
    good = ['merlin']; if (settings.percival !== false) good.push('percival');
    if (settings.lancelot && n >= 7) good.push('lancelot_good');
    evil = ['assassin'];
    if (settings.morgana !== false) evil.push('morgana');
    if (settings.mordred) evil.push('mordred');
    if (settings.oberon) evil.push('oberon');
    if (settings.lancelot && n >= 7) evil.push('lancelot_evil');
    const needE = EVIL_COUNT[n], needG = n - needE;
    if (evil.length > needE || good.length > needG) {
      if (boardOf(settings) !== 'sorcerer') return { good, evil, overflow: true };
      return { good, evil, overflow: true, sorcererFit: 'blocked' };
    }
    while (evil.length < needE) evil.push('minion');
    while (good.length < needG) good.push('servant');
  }
  const base = { good, evil, overflow: false };
  if (boardOf(settings) !== 'sorcerer') return base;
  if (base.overflow) return { good, evil, overflow: true, sorcererFit: 'blocked' };
  const placed = seatSorcererPair(good, evil);
  if (!placed.ok) return { good, evil, overflow: true, sorcererFit: 'unseated' };
  return { good: placed.good, evil: placed.evil, overflow: false, sorcererFit: 'ok', morganaAssassin: placed.morganaAssassin };
}

// 好人術士 replaces one 忠臣. 壞人術士 replaces one 爪牙. With no 爪牙, the
// pair takes the 刺客 seat and 莫甘娜 keeps the knife. If that cannot be done,
// the pair is not seated and the caller must refuse to start.
function seatSorcererPair(goodIn, evilIn) {
  const good = goodIn.slice();
  const evil = evilIn.slice();
  const gi = good.indexOf('servant');
  if (gi < 0) return { ok: false, good, evil };
  const mi = evil.indexOf('minion');
  if (mi >= 0) {
    good[gi] = 'sorcerer_good';
    evil.splice(mi, 1);
    evil.push('sorcerer_evil');
    return { ok: true, good, evil, morganaAssassin: false };
  }
  const ai = evil.indexOf('assassin');
  if (ai < 0 || !evil.includes('morgana')) return { ok: false, good, evil };
  good[gi] = 'sorcerer_good';
  evil.splice(ai, 1);
  evil.push('sorcerer_evil');
  return { ok: true, good, evil, morganaAssassin: true };
}

function currentSide(role, switched) {
  if (!switched) return ROLE_SIDE[role];
  if (role === 'lancelot_good') return 'evil';
  if (role === 'lancelot_evil') return 'good';
  return ROLE_SIDE[role];
}

// What an inspection shows. 搗蛋鬼 is good, but every check must display evil.
// 騙子 shows the side they committed before quest 2. With no commitment yet,
// null means the check has nothing to display. Everyone else shows the true side.
function inspectedSide(role, switched, liarSide) {
  if (role === 'troublemaker') return 'evil';
  if (role === 'liar') return liarSide === 'good' || liarSide === 'evil' ? liarSide : null;
  return currentSide(role, switched);
}

// Pastor is specifically after quest 1. Lady stays on quests 2–4. If both were
// due on the same step, the pastor check finishes before Lady opens.
function inspectionQueue(pastorDue, ladyDue) {
  const q = [];
  if (pastorDue) q.push('pastor');
  if (ladyDue) q.push('lady');
  return q;
}

// Camp on the card stays good. Wins and losses follow the evil team.
function outcomeSide(role, switched) {
  if (role === 'unfaithful') return 'evil';
  return currentSide(role, switched);
}

function canPlayFail(role, switched) {
  if (isSorcerer(role)) return false;
  const side = currentSide(role, switched);
  if (side === 'evil') return true;
  // The "Good Lancelot" character may play fail even while good
  if (role === 'lancelot_good' && !switched) return true;
  return false;
}

// Quest cards are 'success', 'fail', or 'magic'. A player who cannot play
// Failure is rejected and the ballot stays uncounted. Sorcerers may play
// success or magic; anyone else playing magic is rejected.
function normalizeQuestPlay(role, switched, data) {
  const d = data || {};
  const askedMagic = d.card === 'magic' || d.magic === true;
  if (isSorcerer(role)) {
    if (d.card === 'fail' || (d.success === false && !askedMagic)) return { error: '術士不能出失敗牌' };
    if (askedMagic) return { card: 'magic' };
    return { card: 'success' };
  }
  if (askedMagic) return { error: '只有術士可以出魔法牌' };
  const success = d.card === 'fail' ? false : d.card === 'success' ? true : !!d.success;
  if (!success && !canPlayFail(role, switched)) {
    if (role === 'unfaithful') return { error: '不忠僕從只能交出成功，不能出失敗' };
    return { error: '你只能出「成功」' };
  }
  return { card: success ? 'success' : 'fail' };
}

// Usual fail threshold first (including the 4th-mission two-fail rule), then
// an odd magic count flips that result. An even count, including zero, does not.
function resolveQuest(cards, n, round) {
  const norm = (cards || []).map(c => (c === true || c === 'success') ? 'success' : (c === false || c === 'fail') ? 'fail' : c === 'magic' ? 'magic' : 'success');
  const fails = norm.filter(c => c === 'fail').length;
  const magic = norm.filter(c => c === 'magic').length;
  const baseSuccess = fails < (needTwoFails(n, round) ? 2 : 1);
  const magicFlip = magic % 2 === 1;
  return { success: magicFlip ? !baseSuccess : baseSuccess, fails, magic, baseSuccess, magicFlip };
}

// The player who may assassinate. A dedicated 刺客 keeps the knife. On a 術士
// board that replaced the assassin, 莫甘娜 holds it. Standard tables always
// include an assassin, so this stays the assassin there.
function assassinActor(seats) {
  const list = seats || [];
  const dedicated = list.find(s => s && s.role === 'assassin');
  if (dedicated) return dedicated;
  return list.find(s => s && s.role === 'morgana') || null;
}

function needTwoFails(n, round) { return n >= 7 && round === 3; }

// Pregame role avoidance. `avoids[i]` is a role key or null, aligned with `roles`.
// Status:
//   none        — no choice
//   inactive    — chosen role is not in this deal (no effect)
//   applied     — player did not receive the chosen role
//   conflict    — the choice could not be honoured; player still has that role
// The returned assignment is always a permutation of `roles`.
function resolveAvoidance(avoids, roles) {
  const n = roles.length;
  const assign = roles.slice();
  const result = avoids.map(role => ({ role: role || null, status: role ? 'pending' : 'none' }));
  for (let i = 0; i < n; i++) {
    if (avoids[i] && !roles.includes(avoids[i])) result[i].status = 'inactive';
  }
  const active = i => !!(avoids[i] && result[i].status !== 'inactive');
  const violates = (i, role) => active(i) && role === avoids[i];
  let guard = n * n + 2;
  let moved = true;
  while (moved && guard--) {
    moved = false;
    for (let i = 0; i < n; i++) {
      if (!active(i) || assign[i] !== avoids[i]) continue;
      for (let j = 0; j < n; j++) {
        if (j === i || assign[j] === avoids[i] || violates(j, assign[i])) continue;
        const tmp = assign[i]; assign[i] = assign[j]; assign[j] = tmp;
        moved = true;
        break;
      }
    }
  }
  for (let i = 0; i < n; i++) {
    if (!active(i)) continue;
    result[i].status = assign[i] === avoids[i] ? 'conflict' : 'applied';
  }
  return { assign, result };
}

function knowledge(seats, seat, switched) {
  // Use ORIGINAL roles (not switched sides) so mid-game swap doesn't rewrite opening info.
  // 不忠僕從 is good, but Merlin sees that seat as 壞人. Mordred stays hidden.
  // The servant sees only the Assassin. Evildoers do not see the servant.
  const role = seat.role; const out = [];
  for (const o of seats) {
    if (o.pid === seat.pid) continue;
    const os = ROLE_SIDE[o.role];
    // Merlin misses Mordred and the evil sorcerer. The good-camp 不忠僕從 still reads as evil.
    // 搗蛋鬼 is good and is not marked. 騙子 is evil and is marked.
    const merlinMark = (os === 'evil' && o.role !== 'sorcerer_evil') || o.role === 'unfaithful';
    if (role === 'merlin' && merlinMark && o.role !== 'mordred') out.push({ id: o.id, label: '壞人' });
    else if (role === 'percival' && (o.role === 'merlin' || o.role === 'morgana')) out.push({ id: o.id, label: '梅林或莫甘娜' });
    else if ((role === 'lancelot_good' || role === 'lancelot_evil') && (o.role === 'lancelot_good' || o.role === 'lancelot_evil'))
      out.push({ id: o.id, label: '蘭斯洛特' });
    else if (role === 'unfaithful' && o.role === 'assassin') out.push({ id: o.id, label: '刺客' });
    else if (ROLE_SIDE[role] === 'evil' && role !== 'oberon' && os === 'evil' && o.role !== 'oberon')
      out.push({ id: o.id, label: '壞人同伴' });
  }
  return out;
}

function pickFirstLeader(n, env = process.env, randomInt = (max) => crypto.randomInt(max)) {
  const seats = n | 0;
  if (seats < 1) throw new Error('need at least one seat');
  const forced = env && env.FORCE_LEADER;
  const allow = !!(env && env.FORCE_LEADER_TEST === '1');
  if (allow && forced != null && String(forced) !== '' && Number.isInteger(Number(forced))) {
    return ((Number(forced) % seats) + seats) % seats;
  }
  return randomInt(seats);
}

module.exports = {
  TEAM_SIZES, EVIL_COUNT, ROLE_SIDE, ROLE_NAME, PRESETS, UNFAITHFUL_PRESETS, PASTOR_PRESET,
  defaultSettings, boardOf, isSorcerer, presetRoles, currentSide, outcomeSide, canPlayFail, needTwoFails, knowledge, resolveAvoidance,
  normalizeQuestPlay, resolveQuest, assassinActor, inspectedSide, inspectionQueue,
  SPEAK_MS, speakOrder, pickFirstLeader,
};
