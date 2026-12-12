'use strict';
const express = require('express');
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const db = require('./db');
const support = require('./support');
const companions = require('./companions');
const backup = require('./backup');
const { build: buildReview } = require('./review');
const {
  TEAM_SIZES, EVIL_COUNT, ROLE_SIDE, ROLE_NAME,
  defaultSettings, boardOf, presetRoles, currentSide, outcomeSide, canPlayFail, needTwoFails, knowledge, resolveAvoidance,
  normalizeQuestPlay, resolveQuest, assassinActor, isSorcerer, inspectedSide, inspectionQueue,
  SPEAK_MS, speakOrder, pickFirstLeader,
} = require('./rules');

const PORT = process.env.PORT || 3000;
const pubId = (pid) => crypto.createHash('sha256').update(String(pid)).digest('hex').slice(0, 10);
const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const cleanName = (s) => Array.from(String(s || '').replace(/[\u0000-\u001f<>]/g, '').trim()).slice(0, 10).join('') || '騎士';
const ANIMALS = ['fox','panda','duck','squirrel','hedgehog','bunny','bear','redpanda','otter','hamster','shiba','dalmatian','capybara','penguin','koala','cat','wolf','lion','piglet','guineapig','puffer','alien','wolfking','frog','dragonet','tiger','hero','merlin','percival','servant','assassin','mordred','oberon','morgana'];
const FXS = ['none','spot','gold','snow','spark','petals','howl','fire','lightning','signs','ding','harbour','ferry','hop','waddle','ham','silver'];
const EMOTES = ['1f602','1f62d','1f631','1f914','1f60e','1f621','1f64f','1f44d','1f44f','1f525','2764_fe0f','1f608','1f92b','1f440','1f389'];
const emoteAt = new Map();
// cosmetic unlock rules, enforced server-side (GM bypasses all)
const PD_RULE = { wolf: ['free', 0], pumpkin: ['free', 0], devil: ['free', 0], crown: ['free', 0], bow: ['free', 0], santa: ['free', 0], holly: ['free', 0], newmoon: ['games', 1], halo: ['games', 2], egg: ['games', 3], ghost: ['games', 4], witch: ['games', 5], bolo: ['games', 6], tram: ['games', 7], bat: ['games', 8], vampire: ['games', 12], plume: ['wins', 1], taxi: ['wins', 2], merlinhat: ['wins', 3], lotus: ['wins', 5], neon: ['wins', 6], excal: ['wins', 10], laurel: ['mvp', 10], foxqiu: ['games', 9], foxheart: ['games', 15], starmoon: ['games', 11], starplain: ['wins', 4], whiteling: ['wins', 7], darkling: ['wins', 8], skydragon: ['games', 18], foxdance: ['wins', 9], frostmirror: ['free', 0], icesword: ['free', 0], fairylake: ['wins', 12], odineye: ['wins', 14] };
const CB_RULE = { cardback: ['free', 0], cardback_xmas: ['free', 0], cardback_sakura: ['games', 2], cardback_halloween: ['games', 3], cardback_lny: ['games', 6], cardback_starry: ['wins', 3], cardback_neon: ['wins', 5], cardback_amigos: ['wins', 10] };
const FX_NEED = { none: 0, spot: 0, gold: 0, snow: 0, spark: 1, petals: 3, howl: 4, fire: 6, lightning: 10, signs: 0, ding: 2, harbour: 5, ferry: 8, hop: 0, waddle: 3, ham: 7 };
function unlockedBy(rule, st) { if (!rule) return false; const [k, n] = rule; return k === 'free' || (k === 'games' ? st.played : k === 'wins' ? st.won : st.mvp) >= n; }
function sanitizeProfile(user, f, st) {
  // Support cosmetics stay locked until a verified webhook, including for a GM.
  const owned = db.parseBenefits(user);
  if (f.pendant === 'coffee' && !owned.includes('coffee')) f.pendant = 'none';
  if (f.fx === 'silver' && !owned.includes('silver')) f.fx = 'spot';
  if (db.isGM(user)) return null;
  // Ladder unlocks stay. A persisted support frame is an additional path, not a replacement.
  if (f.pendant && f.pendant !== 'none' && f.pendant !== 'laurel' && f.pendant !== 'coffee' && !unlockedBy(PD_RULE[f.pendant], st) && !support.hasSupportFrame(user && user.support_frames, f.pendant)) f.pendant = 'none';
  if (f.fx && st.played < (FX_NEED[f.fx] || 0)) f.fx = 'spot';
  if (f.skins) {
    if (f.skins._cardback && !unlockedBy(CB_RULE[f.skins._cardback], st)) f.skins._cardback = 'cardback';
  }
  return null;
}
async function enforceUnlocks(user, f) {
  const s = await db.getStats(user.id) || {}; const st = { played: s.played || 0, won: s.won || 0, mvp: s.mvp || 0 };
  // MVP rewards (pendant + shiny card effect) require 10 real MVPs — even for GM
  if (f.pendant === 'laurel' && st.mvp < 10) f.pendant = 'none';
  if (f.skins && f.skins._shiny && st.mvp < 10) f.skins._shiny = false;
  return sanitizeProfile(user, f, st);
}
const PENDANTS = ['none','wolf','pumpkin','devil','crown','bow','santa','holly','newmoon','halo','egg','ghost','witch','bolo','tram','bat','vampire','plume','taxi','merlinhat','lotus','neon','excal','laurel','foxqiu','foxheart','starmoon','starplain','whiteling','darkling','skydragon','foxdance','frostmirror','icesword','fairylake','odineye','coffee'];
const cleanAvatar = (s) => ANIMALS.includes(s) || s === 'photo' ? s : 'fox';
const cleanBg = (s) => /^#[0-9a-fA-F]{6}$/.test(String(s)) ? s : '#f3d9a4';
const cleanFx = (s) => FXS.includes(s) ? s : 'spot';
const cleanPendant = (s) => PENDANTS.includes(s) ? s : 'none';

const rooms = new Map();
const vetoCache = new Map(); // userId -> evasion cards left
const pidRoom = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  for (;;) { let c = ''; for (let i = 0; i < 4; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]; if (!rooms.has(c)) return c; }
}

function pubPlayer(p) {
  const o = {
    id: p.id, name: p.name, avatar: p.avatar, bg: p.bg, fx: p.fx, pendant: p.pendant,
    photoUrl: p.avatar === 'photo' ? `/api/avatar/${p.id}?v=${p.pv || 0}` : `/img/av/${p.avatar || 'fox'}.webp`,
    ready: !!p.ready, seat: p.seat,
  };
  // Cosmetic flags only. Payment refs and the benefit ledger stay off the room payload.
  if (p.badge) o.badge = true;
  if (p.spotlight) o.spotlight = true;
  const pet = companions.publicPet(p.pet);
  if (pet) o.pet = pet;
  if (p.speechFrame) o.speechFrame = true;
  if (p.frame && companions.FRAMES.includes(p.frame)) o.frame = p.frame;
  return o;
}
function seated(room) { return room.seats.map((p, i) => p && { ...p, seat: i + 1 }).filter(Boolean); }
function findPlayer(room, pid) { return room.seats.find(p => p && p.pid === pid) || null; }
function findSeat(room, pid) { return room.seats.findIndex(p => p && p.pid === pid); }
function inGameSeat(room, pid) { return !!(room.game && room.game.seats.some(s => s && s.pid === pid)); }
function isSeatedPid(room, pid) { return !!findPlayer(room, pid) || inGameSeat(room, pid); }
// A reserved game seat must come back as that seat. If the lobby row was lost
// on restore, rebuild it from the live game seat so rejoin is not a spectator.
function ensureLobbySeat(room, pid) {
  if (!room || !pid || findPlayer(room, pid) || !room.game || !Array.isArray(room.game.seats) || !Array.isArray(room.seats)) return;
  const i = room.game.seats.findIndex(s => s && s.pid === pid);
  if (i < 0) return;
  const cur = room.seats[i];
  if (cur && cur.pid && cur.pid !== pid) return;
  const gs = room.game.seats[i];
  room.seats[i] = { pid, id: gs.id, name: gs.name, avatar: gs.avatar, bg: gs.bg, fx: gs.fx, pendant: gs.pendant || 'none', pv: gs.pv || 0, ready: false, seat: i + 1 };
}
function rememberWatcher(room, socket) {
  if (!socket || !socket.data || !socket.data.pid) return;
  room.watchers = room.watchers || {};
  const d = socket.data;
  room.watchers[d.pid] = { name: d.name || '觀戰', avatar: d.avatar || 'fox', bg: d.bg, fx: d.fx, pendant: d.pendant || 'none', pv: d.pv || 0 };
}
function spectatorList(room) {
  const seated = new Set();
  for (const p of room.seats) if (p) seated.add(p.pid);
  if (room.game) for (const p of room.game.seats) seated.add(p.pid);
  const out = [], seen = new Set();
  for (const so of io.sockets.sockets.values()) {
    if (so.data.room === room.code && so.data.pid && !seated.has(so.data.pid) && !seen.has(so.data.pid)) {
      seen.add(so.data.pid);
      const d = so.data;
      out.push({ id: pubId(d.pid), name: d.name || '觀戰', avatar: d.avatar || 'fox', bg: d.bg, pendant: d.pendant || 'none', pv: d.pv || 0, online: true });
    }
  }
  for (const [pid, w] of Object.entries(room.watchers || {})) {
    if (!seated.has(pid) && !seen.has(pid))
      out.push({ id: pubId(pid), name: (w && w.name) || '觀戰', avatar: (w && w.avatar) || 'fox', bg: w && w.bg, pendant: (w && w.pendant) || 'none', pv: (w && w.pv) || 0, online: false });
  }
  return out;
}
function newPlayer(pid, d, seat) {
  return { pid, id: pubId(pid), name: d.name || '騎士', avatar: d.avatar || 'fox', bg: d.bg, fx: d.fx, pendant: d.pendant || 'none', pv: d.pv || 0, ready: false, seat, badge: !!d.badge, spotlight: !!d.spotlight, pet: companions.publicPet(d.pet), speechFrame: !!d.speechFrame, frame: companions.FRAMES.includes(d.frame) ? d.frame : '' };
}
function applyProfile(p, d) { p.name = d.name; p.avatar = d.avatar; p.bg = d.bg; p.fx = d.fx; p.pendant = d.pendant || 'none'; p.pv = d.pv || 0; p.badge = !!d.badge; p.spotlight = !!d.spotlight; }

function makeRoom(host) {
  const code = newCode();
  const capacity = 8;
  const room = {
    code, hostPid: host.pid, createdAt: Date.now(), touched: Date.now(),
    capacity, seats: Array(capacity).fill(null),
    settings: defaultSettings(capacity),
    game: null, eventSeq: 0, members: new Set([host.pid]),
    avoid: {}, avoidResult: {},
  };
  room.seats[0] = newPlayer(host.pid, host, 1);
  rooms.set(code, room);
  return room;
}

function onlinePids(room) {
  const s = new Set(); for (const so of io.sockets.sockets.values()) if (so.data.room === room.code && so.data.pid) s.add(so.data.pid); return s;
}
function pickNextHost(room, oldPid) {
  const n = room.seats.length; const from = Math.max(0, room.seats.findIndex(p => p && p.pid === oldPid));
  const online = onlinePids(room); const cands = [];
  for (let k = 1; k <= n; k++) { const p = room.seats[(from + k) % n]; if (p && p.pid !== oldPid) cands.push(p); }
  const pick = cands.find(p => online.has(p.pid)) || cands[0];
  if (pick) {
    room.hostPid = pick.pid; pick.ready = false;
    const pin = discovery.get(room.code);
    if (pin) pin.hostPid = pick.pid;
    room.lastEvent = { seq: ++room.eventSeq, type: 'host', id: pick.id, name: pick.name };
    return true;
  }
  return false;
}
function standUp(room, pid) {
  const i = findSeat(room, pid);
  if (i >= 0) room.seats[i] = null;
  voiceDrop(room, pid);
}

function setCapacity(room, n) {
  const board = boardOf(room.settings);
  n = Math.max(5, Math.min(12, n | 0));
  if (board === 'unfaithful' && n !== 9 && n !== 10) n = 10;
  const old = room.seats;
  const next = Array(n).fill(null);
  for (let i = 0; i < n; i++) next[i] = old[i] || null;
  room.seats = next;
  room.capacity = n;
  // standing extra seats already dropped. 牧師 does not rewrite the player count.
  const fixedBoard = board === 'unfaithful' || board === 'pastor';
  room.settings = { ...room.settings, ...defaultSettings(n), excalibur: !!room.settings.excalibur, veto: !!room.settings.veto, mic: !!room.settings.mic, lancelot: fixedBoard ? false : (n >= 11 ? (room.settings.lancelot !== false) : !!room.settings.lancelot), board };
  if (fixedBoard) room.settings.advanced = false;
  room.seats.forEach(p => { if (p) p.ready = false; });
}

function buildRoles(n, s) {
  if (s && s.board === 'unfaithful' && n !== 9 && n !== 10) return { error: '不忠僕從版只供 9 或 10 人，其他人數未有此陣容' };
  if (s && boardOf(s) === 'pastor' && n !== 10) return { error: '牧師板子只供 10 人' };
  const { good, evil, overflow, sorcererFit, pastorFit } = presetRoles(n, s);
  if (overflow) {
    if (pastorFit === 'count') return { error: '牧師板子只供 10 人' };
    if (s && s.board === 'unfaithful') return { error: '不忠僕從版只供 9 或 10 人，其他人數未有此陣容' };
    if (sorcererFit === 'unseated' || sorcererFit === 'blocked') return { error: `${n} 人局裝不下術士一對。請調整進階角色；唔會悄悄拿掉術士。` };
    return { error: `${n} 人局角色數量超出陣營人數，請調整進階設定` };
  }
  const forced = process.env.FORCE_DEAL;
  if (forced) {
    const roles = String(forced).split(',').map(x => x.trim()).filter(Boolean);
    if (roles.length === n && roles.every(r => ROLE_SIDE[r])) return { roles };
  }
  return { roles: shuffle(good.concat(evil)) };
}

async function cardsOf(pid) {
  if (!vetoCache.has(pid)) vetoCache.set(pid, await db.getVetoCards(pid));
  return vetoCache.get(pid);
}
async function startGame(room) {
  const n = room.capacity;
  if (room.seats.some(s => !s)) return `還有空位（${seated(room).length}/${n}）`;
  const { roles, error } = buildRoles(n, room.settings);
  if (error) return error;
  const players = seated(room);
  room.avoid = room.avoid || {};
  room.avoidResult = room.avoidResult || {};
  const raw = players.map(p => room.avoid[p.pid] || null);
  const cards = [];
  for (const p of players) cards.push(await cardsOf(p.pid));
  // A choice with no cards is not applied. GM inventory is 999, so it stays eligible.
  const gated = raw.map((role, i) => (role && cards[i] > 0) ? role : null);
  const { assign, result } = resolveAvoidance(gated, roles);
  for (let i = 0; i < players.length; i++) {
    if (raw[i] && cards[i] <= 0) result[i] = { role: raw[i], status: 'insufficient' };
  }
  const seats = players.map((p, i) => ({ pid: p.pid, id: p.id, name: p.name, avatar: p.avatar, bg: p.bg, fx: p.fx, pendant: p.pendant, pv: p.pv || 0, role: assign[i], badge: !!p.badge, spotlight: !!p.spotlight, pet: companions.publicPet(p.pet), speechFrame: !!p.speechFrame, frame: companions.FRAMES.includes(p.frame) ? p.frame : '' }));
  const leader = pickFirstLeader(n);
  const lance = !!(room.settings.lancelot && seats.some(s => s.role === 'lancelot_good'));
  // Online (網殺, mic on) opens with the 15s NIGHT phase for role reveal and
  // recognition; face-to-face (mic off) keeps the old flow and opens directly
  // in team discussion, discussion 1.
  const online = micMode(room);
  room.game = {
    gid: crypto.randomUUID(), startedAt: Date.now(), n, seats, settings: { ...room.settings },
    round: 0, leader, rejects: 0,
    lady: room.settings.lady ? (leader - 1 + n) % n : -1,
    ladyStartId: room.settings.lady ? seats[(leader - 1 + n) % n].id : null,
    ladyUsed: room.settings.lady ? [seats[(leader - 1 + n) % n].id] : [],
    ladyLog: [],
    firstLeaderId: seats[leader].id,
    pastor: null,
    pastorDone: false,
    pastorThenLady: false,
    ladyHold: null,
    liarVeil: seats.some(s => s.role === 'liar') ? { side: null, locked: false } : null,
    phase: online ? 'night' : 'team', discuss: online ? 0 : 1, team: [], votes: {}, questVotes: {},
    quests: [null, null, null, null, null],
    rounds: [[], [], [], [], []],
    assassinTarget: null, winner: null, reason: '', endedAt: null,
    sword: null, swordFlipped: null,
    lance, lanceSwitched: false, lanceDeck: lance ? shuffle(['switch', 'switch', 'stay', 'stay', 'stay']) : [], lanceLog: [],
    vetoUsed: [], vetoBlocked: {},
    avoidDebited: {},
  };
  // Charge one card only when the deal honours the choice (final role is not the
  // chosen role). Inactive, conflict, and insufficient choices are not charged.
  // avoidDebited makes a second pass over this same game a no-op.
  for (let i = 0; i < players.length; i++) {
    const pid = players[i].pid;
    if (!raw[i]) continue;
    const status = result[i].status;
    room.avoidResult[pid] = { gid: room.game.gid, status, role: raw[i] };
    delete room.avoid[pid];
    if (status === 'applied' && !room.game.avoidDebited[pid]) {
      room.game.avoidDebited[pid] = true;
      const left = await db.consumeVeto(pid);
      if (left >= 0) vetoCache.set(pid, left);
    }
  }
  room.lastEvent = { seq: ++room.eventSeq, type: 'start' };
  return null;
}

function scoreGame(g) {
  const sideOf = (s) => currentSide(s.role, g.lanceSwitched);
  const stakeOf = (s) => outcomeSide(s.role, g.lanceSwitched);
  const scores = {};
  for (const s of g.seats) {
    const items = []; const my = sideOf(s); const won = stakeOf(s) === g.winner;
    if (won) items.push(['勝利', 12]);
    let correct = 0;
    for (const props of g.rounds) for (const p of props) {
      if (!(s.id in p.votes)) continue;
      const evilOn = p.team.some(id => sideOf(g.seats.find(x => x.id === id)) === 'evil');
      const goodV = my === 'good' ? (p.votes[s.id] === !evilOn) : (p.votes[s.id] === evilOn);
      if (goodV) correct++;
    }
    if (correct) items.push([`正確投票 ×${correct}`, correct * 2]);
    let qs = 0; for (const q of g.quests) if (q && q.team.includes(s.id) && (q.success ? 'good' : 'evil') === my) qs++;
    // Three points per quest for games scored from now on. A saved breakdown is not rewritten.
    if (qs) items.push([`完成任務 ×${qs}`, qs * 3]);
    if (won && g.n > 5) items.push([`${g.n} 人局加成`, g.n - 5]);
    if (g.assassinTarget) {
      const actor = assassinActor(g.seats);
      if (actor && s.id === actor.id && g.seats.find(x => x.id === g.assassinTarget)?.role === 'merlin') items.push(['一擊刺中梅林', 5]);
      if (s.role === 'merlin' && g.seats.find(x => x.id === g.assassinTarget)?.role !== 'merlin') items.push(['梅林成功隱藏', 5]);
    }
    scores[s.id] = { total: items.reduce((a, x) => a + x[1], 0), items };
  }
  const order = g.seats.map(s => s.id).sort((a, b) => (scores[b].total - scores[a].total) || ((stakeOf(g.seats.find(s => s.id === b)) === g.winner) - (stakeOf(g.seats.find(s => s.id === a)) === g.winner)));
  order.forEach((id, i) => scores[id].rank = i + 1);
  const hl = [];
  const mordred = g.seats.find(s => s.role === 'mordred');
  if (mordred && g.quests.some(q => q && q.team.includes(mordred.id))) hl.push(`莫德雷德 ${mordred.name} 成功混入任務隊伍`);
  const merlin = g.seats.find(s => s.role === 'merlin');
  if (g.assassinTarget) {
    const hitMerlin = g.seats.find(s => s.id === g.assassinTarget)?.role === 'merlin';
    if (g.assassinBy === 'unfaithful') hl.push(hitMerlin ? `不忠僕從不參與討論，直接刺中梅林 ${merlin.name}` : `不忠僕從開刀未中，梅林 ${merlin.name} 安然無恙`);
    else hl.push(hitMerlin ? `刺客一擊即中，梅林 ${merlin.name} 倒下` : `梅林 ${merlin.name} 完美隱藏到最後`);
  }
  if (g.lanceLog.some(l => l.switched)) hl.push('蘭斯洛特的忠誠發生了變化');
  const maxRej = Math.max(0, ...g.rounds.map(r => r.filter(p => !p.approved).length));
  if (maxRej >= 3) hl.push(`同一輪連續被否決 ${maxRej} 次`);
  const qres = g.quests.filter(Boolean);
  if (qres.length === 3 && qres.every(q => q.success)) hl.push('三連勝！好人任務零失誤');
  if (qres.length === 3 && qres.every(q => !q.success)) hl.push('三連敗！壞人全面滲透');
  return { scores, mvp: order[0], runnerUp: order[1], highlights: hl };
}

async function settleCompanions(room, g) {
  if (!g || g.winner === 'none' || !g.scores) return [];
  const carriers = g.seats.filter(s => s.pet && s.pet.id).length;
  const panda = g.seats.some(s => s.pet && s.pet.id === 'panda');
  const aura = panda ? Math.min(20, Math.max(0, carriers - 1) * 10) : 0;
  const moonwolf = g.seats.some(s => s.pet && s.pet.id === 'moonwolf');
  const moonAura = moonwolf ? Math.min(16, Math.max(0, carriers - 1) * 8) : 0;
  const rewards = [];
  for (const s of g.seats) {
    if (!s.pid) continue;
    const sizes = [];
    for (const q of g.quests || []) if (q && Array.isArray(q.team) && q.team.includes(s.id)) sizes.push(q.team.length);
    try {
      const out = await db.withEconomy(s.pid, async () => {
        const econ = await db.getEconomy(s.pid);
        const r = companions.settle(econ, {
          won: outcomeSide(s.role, g.lanceSwitched) === g.winner,
          mvp: g.mvp === s.id,
          evilWin: g.winner === 'evil',
          aura,
          moonAura,
          teamSizes: sizes,
        }, Math.random);
        await db.saveEconomy(s.pid, r.state);
        return r;
      });
      const grant = companions.publicGrant(out && out.grant);
      rewards.push({ id: s.id, coins: grant.coins, exp: grant.exp, diamonds: grant.diamonds, notes: grant.notes });
      const econ = await db.getEconomy(s.pid);
      const pet = companions.publicPetFromState(econ);
      s.pet = pet;
      s.speechFrame = !!econ.speechFrame;
      const lobby = (room.seats || []).find(p => p && p.pid === s.pid);
      if (lobby) { lobby.pet = pet; lobby.speechFrame = !!econ.speechFrame; }
    } catch (e) { console.error('pet settle', e.message); }
  }
  return rewards;
}

async function endGame(room, winner, reason) {
  const g = room.game;
  if (!g || g.settled) return;
  g.settled = true;
  g.phase = 'end'; g.winner = winner; g.reason = reason; g.endedAt = Date.now();
  clearFloor(room);
  muteExcept(room, null);
  const early = winner === 'none';
  if (early) g.early = true;
  const { scores, mvp, runnerUp, highlights } = early ? { scores: null, mvp: null, runnerUp: null, highlights: [] } : scoreGame(g);
  g.scores = scores; g.mvp = mvp; g.runnerUp = runnerUp; g.highlights = highlights;
  room.lastEvent = { seq: ++room.eventSeq, type: 'end', winner, reason, early };
  const mvpPid = g.seats.find(s => s.id === mvp)?.pid;
  const rec = {
    gid: g.gid, room: room.code, startedAt: g.startedAt, endedAt: g.endedAt, n: g.n, winner, reason,
    settings: g.settings,
    players: g.seats.map((s, i) => ({ id: s.id, name: s.name, avatar: s.avatar, bg: s.bg, pendant: s.pendant, pv: s.pv || 0, role: s.role, side: currentSide(s.role, g.lanceSwitched), winsWith: outcomeSide(s.role, g.lanceSwitched), seat: i + 1 })),
    quests: g.quests.map(q => q ? { success: q.success, fails: q.fails, team: q.team, sword: q.sword, flipped: q.flipped } : null),
    rounds: g.rounds, ladyLog: g.ladyLog, ladyStartId: g.ladyStartId || null, ladyUsed: g.ladyUsed || [],
    lanceLog: g.lanceLog, assassinTarget: g.assassinTarget, assassinBy: g.assassinBy || null, identifyResult: g.identifyResult || null,
    scores, mvp, runnerUp, highlights, review: buildReview({
      players: g.seats.map((s, i) => ({ ...s, seat: i + 1, role: s.role, name: s.name, id: s.id })),
      quests: g.quests, rounds: g.rounds, ladyLog: g.ladyLog, ladyStartId: g.ladyStartId, ladyUsed: g.ladyUsed,
      settings: g.settings, winner: g.winner,
    }),
    pids: g.seats.map(s => s.pid), mvpPid, early,
  };
  try { g.petRewards = await settleCompanions(room, g); } catch (e) { console.error('pets', e.message); g.petRewards = []; }
  try { await db.saveGame(rec); } catch (e) { console.error('saveGame', e); }
  for (const s of g.seats) db.getVetoCards(s.pid).then(c => { vetoCache.set(s.pid, c); }).catch(() => {});
  setTimeout(() => rooms.has(room.code) && broadcast(room), 800);
}

function openDiscussion(g) {
  g.phase = 'team';
  g.discuss = (g.discuss || 0) + 1;
}

// Online (網殺) phase clock: every timed phase has a fixed server-side
// deadline. When the clock runs out the server advances the phase with the
// safe default (night -> team, vote -> reject, quest -> success, assassin
// -> good wins, end -> back to the lobby). Team discussion is timed only
// when the mic is on; without a mic the leader picks at leisure. The key
// (phase:round:discuss) makes arming idempotent: repeated calls while the
// phase is unchanged do not reset the clock.
const PHASE_MS = {
  night: Number(process.env.PHASE_NIGHT_MS) > 0 ? Number(process.env.PHASE_NIGHT_MS) : 15000,
  vote: Number(process.env.PHASE_VOTE_MS) > 0 ? Number(process.env.PHASE_VOTE_MS) : 20000,
  quest: Number(process.env.PHASE_QUEST_MS) > 0 ? Number(process.env.PHASE_QUEST_MS) : 15000,
  assassin: Number(process.env.PHASE_ASSASSIN_MS) > 0 ? Number(process.env.PHASE_ASSASSIN_MS) : 30000,
  end: Number(process.env.PHASE_END_MS) > 0 ? Number(process.env.PHASE_END_MS) : 15000,
};
const TEAM_DISCUSS_MS = Number(process.env.TEAM_DISCUSS_MS) > 0 ? Number(process.env.TEAM_DISCUSS_MS) : 60000;
// Phase timers live in this module-level map, NOT on the game object:
// roomSnapshot() JSON-serialises the room for persistence, and a Timeout
// object is circular (JSON.stringify throws and kills the server).
const phaseTimers = new Map();
function clearPhaseTimer(room) {
  if (!room) return;
  const t = phaseTimers.get(room.code);
  if (t) { clearTimeout(t); phaseTimers.delete(room.code); }
}
function phaseKey(g) { return g.phase + ':' + (g.round || 0) + ':' + (g.discuss || 0); }
function armPhaseTimer(room) {
  const g = room && room.game;
  if (!g) return;
  // Phase clocks are an online-mode (mic on) feature. Face-to-face keeps the
  // old untimed flow: no countdown, no auto-defaults.
  if (!micMode(room)) { clearPhaseTimer(room); g.phaseEndsAt = 0; g._timedKey = ''; return; }
  let ms = PHASE_MS[g.phase];
  // Stage 4: the team discussion clock follows the speaking mode — the
  // open-mic round length (or no clock when unlimited), the full-speaker
  // backstop in turn mode, the old backstop in hand mode.
  if (g.phase === 'team') ms = teamDiscussMs(room);
  if (!ms) { clearPhaseTimer(room); g.phaseEndsAt = 0; g._timedKey = ''; return; }
  const key = phaseKey(g);
  if (g._timedKey === key) return;
  clearPhaseTimer(room);
  g._timedKey = key;
  g.phaseEndsAt = Date.now() + ms;
  const token = key;
  phaseTimers.set(room.code, setTimeout(() => {
    phaseTimers.delete(room.code);
    if (!rooms.has(room.code) || !room.game || room.game._timedKey !== token) return;
    phaseTimeout(room).catch(e => console.error('phaseTimeout', e));
  }, ms));
}
async function phaseTimeout(room) {
  const g = room.game;
  if (!g) return;
  switch (g.phase) {
    case 'night': {
      // Night is over: roles are dealt, move to the first team discussion.
      openDiscussion(g);
      break;
    }
    case 'team': {
      // Discussion time is up: force the floor into select so the leader picks.
      const f = floors.get(room.code);
      if (f && f.status === 'speak') finishSpeaking(room);
      // Hand mode has no floor: end the grant and clear raised hands so the
      // leader can pick. Open mode needs nothing — the leader can already
      // propose at any time.
      if (voiceMode(room) === 'hand') { revokeGrant(room); room.hands = {}; }
      break;
    }
    case 'vote': {
      // Anyone who has not voted defaults to reject, then settle as normal.
      for (const s of g.seats) if (!(s.id in g.votes)) await castVote(room, s, false);
      break;
    }
    case 'quest': {
      // Anyone who has not played defaults to success, then settle as normal.
      for (const s of g.seats) if (g.team.includes(s.id) && !(s.id in g.questVotes)) await castQuest(room, s, 'success');
      break;
    }
    case 'assassin': {
      await endGame(room, 'good', '刺殺時間已過，刺客未能指認梅林，好人勝利');
      break;
    }
    case 'end': {
      // Recap time is over: back to the lobby, seats kept.
      clearPhaseTimer(room);
      room.game = null;
      room.seats.forEach(p => { if (p) p.ready = false; });
      room.lastEvent = { seq: ++room.eventSeq, type: 'lobby' };
      break;
    }
    default:
      break;
  }
  // The floor follows the phase: it opens when team discussion starts and is
  // cleared when the game leaves team discussion.
  syncFloor(room);
  armPhaseTimer(room);
  broadcast(room);
}

function openAssassin(g) {
  g.phase = 'assassin';
  g.defectorId = null;
  if (g.seats.some(s => s.role === 'unfaithful')) {
    g.servantHunt = 'choose';
    g.identifyResult = null;
  } else {
    g.servantHunt = null;
    g.identifyResult = null;
  }
}

function afterQuest(room, qev) {
  const g = room.game;
  const goodWins = g.quests.filter(q => q && q.success).length;
  const evilWins = g.quests.filter(q => q && !q.success).length;
  if (evilWins >= 3) return endGame(room, 'evil', '三個任務失敗，壞人勝利').then(() => { room.lastEvent = { seq: room.eventSeq, ...qev, then: 'end' }; });
  if (goodWins >= 3) { openAssassin(g); return; }
  // Lancelot card after quests 2–4 (rounds 1,2,3)
  if (g.lance && g.round >= 1 && g.round <= 3 && g.lanceDeck.length) {
    const card = g.lanceDeck.shift();
    const switched = card === 'switch';
    if (switched) g.lanceSwitched = !g.lanceSwitched;
    g.lanceLog.push({ round: g.round, card, switched: g.lanceSwitched });
    qev.lance = { card, switched: g.lanceSwitched };
    room.lastEvent = { seq: ++room.eventSeq, ...qev };
    continueAfterQuest(room);
    return;
  }
  continueAfterQuest(room);
}

function pastorDue(g) {
  return !!(g.settings && g.settings.board === 'pastor' && g.round === 0 && !g.pastorDone);
}
function ladyDue(g) {
  return g.lady >= 0 && g.round >= 1 && g.round <= 3;
}
function lockLiarVeil(g) {
  if (!g.liarVeil || g.liarVeil.locked) return;
  if (g.liarVeil.side !== 'good' && g.liarVeil.side !== 'evil') g.liarVeil.side = 'evil';
  g.liarVeil.locked = true;
}
function passLeader(g) {
  g.leader = (g.leader + 1) % g.n;
}
// Round and team-building open after any pastor or lady step. The crown has
// already moved, so this must not step it again.
function openNextTeam(room) {
  const g = room.game;
  if (g.round === 0) lockLiarVeil(g);
  g.round++;
  openDiscussion(g);
}
function shownFor(g, role) {
  const picked = g.liarVeil && (g.liarVeil.side === 'good' || g.liarVeil.side === 'evil') ? g.liarVeil.side : null;
  return inspectedSide(role, g.lanceSwitched, picked);
}
function openPastor(g) {
  const target = g.seats.find(s => s.id === g.firstLeaderId) || g.seats[0];
  let shown = shownFor(g, target.role);
  if (shown == null && target.role === 'liar') {
    lockLiarVeil(g);
    shown = 'evil';
  }
  const pastor = g.seats.find(s => s.role === 'pastor');
  g.phase = 'pastor';
  g.pastor = {
    targetId: target.id,
    pending: shown == null,
    side: shown,
    self: !!(pastor && pastor.id === target.id),
  };
}
function continueAfterQuest(room) {
  const g = room.game;
  const queue = inspectionQueue(pastorDue(g), ladyDue(g));
  // Same clockwise step as a rejected proposal. The crown moves with the
  // published result. Pastor and Lady do not choose the next leader, and
  // acknowledging either check must not step the crown a second time.
  passLeader(g);
  if (queue[0] === 'pastor') {
    g.pastorThenLady = queue.includes('lady');
    openPastor(g);
    return;
  }
  if (queue[0] === 'lady') {
    g.phase = 'lady';
    return;
  }
  openNextTeam(room);
}
function leavePastor(room) {
  const g = room.game;
  g.pastorDone = true;
  if (g.pastorThenLady) {
    g.pastorThenLady = false;
    g.phase = 'lady';
    return;
  }
  if (ladyDue(g)) {
    g.phase = 'lady';
    return;
  }
  openNextTeam(room);
}
function finishLady(room, holderId, targetIdx, side) {
  const g = room.game;
  const t = g.seats[targetIdx];
  g.ladyHold = null;
  g.ladyLog.push({ round: g.round, holder: holderId, target: t.id, side });
  g.ladyUsed.push(t.id);
  g.lady = targetIdx;
  room.lastEvent = { seq: ++room.eventSeq, type: 'lady', holder: holderId, target: t.id };
  openNextTeam(room);
}

// Record one team vote and settle the ballot once everyone has voted.
// Shared by the player's vote action and the phase timer (unvoted players
// default to reject when the 20s clock runs out).
async function castVote(room, seat, approve) {
  const g = room.game;
  if (!g || g.phase !== 'vote' || seat.id in g.votes) return false;
  g.votes[seat.id] = !!approve;
  if (Object.keys(g.votes).length === g.n) {
    const yes = Object.values(g.votes).filter(Boolean).length;
    const approved = yes * 2 > g.n;
    const rec = { leader: g.seats[g.leader].id, team: g.team.slice(), votes: { ...g.votes }, approved, yes, no: g.n - yes, attempt: g.rejects + 1 };
    g.rounds[g.round].push(rec);
    room.lastEvent = { seq: ++room.eventSeq, type: 'vote', round: g.round, ...rec };
    if (approved) {
      g.rejects = 0;
      if (g.settings.excalibur) { g.phase = 'sword'; g.sword = null; }
      else { g.phase = 'quest'; g.questVotes = {}; }
    } else {
      g.rejects++;
      if (g.rejects >= 5) {
        g.team = [];
        await endGame(room, 'evil', '連續 5 次組隊被否決，壞人勝利');
        room.lastEvent = { ...room.lastEvent, prev: rec };
      } else {
        passLeader(g);
        g.team = [];
        openDiscussion(g);
      }
    }
    g.votes = {};
    return true;
  }
  return false;
}

// Record one quest card and finish the quest once the whole team has played.
// Shared by the player's quest action and the phase timer (unplayed team
// members default to success when the 15s clock runs out).
async function castQuest(room, seat, card) {
  const g = room.game;
  if (!g || g.phase !== 'quest' || !g.team.includes(seat.id) || seat.id in g.questVotes) return false;
  g.questVotes[seat.id] = card === 'magic' ? 'magic' : card === 'success';
  if (Object.keys(g.questVotes).length === g.team.length) {
    if (g.sword) { g.phase = 'swordflip'; }
    else await finishQuest(room);
    return true;
  }
  return false;
}

async function act(room, pid, type, data) {
  const g = room.game; const isHost = room.hostPid === pid;
  const member = room.members.has(pid);
  switch (type) {
    case 'capacity': {
      if (!isHost) return '只有房主可以修改人數';
      if (g && g.phase !== 'end') return '遊戲進行中';
      const n = data.n | 0;
      if (room.settings.board === 'unfaithful' && n !== 9 && n !== 10) return '不忠僕從版只供 9 或 10 人，其他人數未有此陣容';
      // 牧師 keeps whatever count the room already has. Start refuses anything but 10.
      setCapacity(room, n);
      return null;
    }
    case 'settings': {
      if (!isHost) return '只有房主可以修改';
      const live = g && g.phase !== 'end';
      const keys = Object.keys(data || {});
      const onlyLive = keys.every(k => k === 'mic' || k === 'voice' || k === 'speakSecs' || k === 'handSecs' || k === 'openSecs');
      if (live && !onlyLive) return '遊戲進行中';
      if ('mic' in data) {
        room.settings.mic = !!data.mic;
        if (!room.settings.mic) { silenceRoom(room); room.hands = {}; room.voiceGrant = null; }
      }
      if ('voice' in data) {
        const v = data.voice === 'open' || data.voice === 'hand' || data.voice === 'turn' ? data.voice : '';
        if (!v) return '無效發言規則';
        room.settings.voice = v;
        room.settings.mic = true;
        if (v !== 'hand') { room.hands = {}; revokeGrant(room); }
      }
      // Stage 4: speaking durations are host-only and live-changeable, even
      // mid-game. A new value applies to the next speaker / grant / round;
      // the running timer is only changed by ＋15 秒.
      if ('speakSecs' in data) {
        const v = Number(data.speakSecs);
        if (!SPEAK_SECS.includes(v)) return '發言秒數無效';
        room.settings.speakSecs = v;
      }
      if ('handSecs' in data) {
        const v = Number(data.handSecs);
        if (!HAND_SECS.includes(v)) return '放麥秒數無效';
        room.settings.handSecs = v;
      }
      if ('openSecs' in data) {
        const v = Number(data.openSecs);
        if (!OPEN_SECS.includes(v)) return '自由麥秒數無效';
        room.settings.openSecs = v;
      }
      if (onlyLive) return null;
      if ('board' in data) {
        if (data.board !== 'standard' && data.board !== 'sorcerer' && data.board !== 'unfaithful' && data.board !== 'pastor') return '無效板子';
        room.settings.board = data.board;
        if (data.board === 'unfaithful') {
          room.settings.lancelot = false;
          room.settings.advanced = false;
          if (room.capacity !== 9 && room.capacity !== 10) setCapacity(room, 10);
        }
        if (data.board === 'pastor') {
          room.settings.lancelot = false;
          room.settings.advanced = false;
        }
      }
      if (room.settings.board === 'unfaithful') {
        if (data.lancelot) return '不忠僕從版陣容已固定，不能同時加入蘭斯洛特';
        if (data.advanced || ['percival', 'morgana', 'mordred', 'oberon'].some(k => k in data)) return '不忠僕從版陣容已固定，不能改動角色';
      }
      if (room.settings.board === 'pastor') {
        if (data.lancelot) return '牧師板子陣容已固定，不能同時加入蘭斯洛特';
        if (data.advanced || ['percival', 'morgana', 'mordred', 'oberon'].some(k => k in data)) return '牧師板子陣容已固定，不能改動角色';
      }
      for (const k of ['lady', 'excalibur', 'lancelot', 'veto', 'advanced', 'percival', 'morgana', 'mordred', 'oberon'])
        if (k in data) room.settings[k] = !!data[k];
      if (['percival', 'morgana', 'mordred', 'oberon'].some(k => k in data)) room.settings.advanced = true;
      if (room.settings.board === 'unfaithful' || room.settings.board === 'pastor') {
        room.settings.lancelot = false;
        room.settings.advanced = false;
      }
      return null;
    }
    case 'sit': {
      const i = (data.seat | 0) - 1;
      if (i < 0 || i >= room.capacity) return '無效座位';
      // Mid-game the only open seat is one the host released. The sitter inherits
      // that seat's role and in-game state; the public id stays so votes still match.
      if (g && g.phase !== 'end') {
        const gs = g.seats[i];
        if (!gs || !gs.claimable || gs.pid) return '遊戲進行中';
        if (isSeatedPid(room, pid)) return '你已經就座';
        const holder = [...io.sockets.sockets.values()].find(s => s.data.pid === pid);
        const d = holder ? holder.data : {};
        gs.pid = pid;
        gs.claimable = false;
        if (d.name) gs.name = d.name;
        if (d.avatar) gs.avatar = d.avatar;
        if (d.bg) gs.bg = d.bg;
        if (d.fx) gs.fx = d.fx;
        if (d.pendant) gs.pendant = d.pendant;
        if (d.pv) gs.pv = d.pv;
        gs.badge = !!d.badge; gs.spotlight = !!d.spotlight;
        gs.pet = companions.publicPet(d.pet); gs.speechFrame = !!d.speechFrame; gs.frame = companions.FRAMES.includes(d.frame) ? d.frame : '';
        room.seats[i] = { pid, id: gs.id, name: gs.name, avatar: gs.avatar, bg: gs.bg, fx: gs.fx, pendant: gs.pendant || 'none', pv: gs.pv || 0, ready: false, seat: i + 1, badge: !!d.badge, spotlight: !!d.spotlight, pet: gs.pet, speechFrame: gs.speechFrame, frame: gs.frame };
        if (room.watchers) delete room.watchers[pid];
        return null;
      }
      if (room.seats[i] && room.seats[i].pid !== pid) return '這個座位已經有人';
      const cur = findSeat(room, pid);
      const sock = [...io.sockets.sockets.values()].find(s => s.data.pid === pid);
      const d = sock ? sock.data : {};
      if (cur >= 0) { if (cur === i) return null; room.seats[i] = room.seats[cur]; room.seats[cur] = null; room.seats[i].seat = i + 1; room.seats[i].ready = false; }
      else room.seats[i] = newPlayer(pid, d, i + 1);
      room.lastEvent = { seq: ++room.eventSeq, type: 'sit', id: pubId(pid), seat: i + 1 };
      return null;
    }
    case 'stand': {
      if (g && g.phase !== 'end') return '遊戲進行中';
      const target = data.id ? room.seats.find(p => p && p.id === data.id) : findPlayer(room, pid);
      if (!target) return '該玩家未就座';
      if (target.pid !== pid && !isHost) return '只有房主可以請人離座';
      const wasHost = target.pid === room.hostPid;
      standUp(room, target.pid);
      if (wasHost) pickNextHost(room, target.pid);
      return null;
    }
    case 'release': {
      if (!isHost) return '只有房主可以釋出座位';
      const id = String((data && data.id) || '');
      if (g && g.phase !== 'end') {
        const gi = g.seats.findIndex(s => s && s.id === id);
        if (gi < 0) return '該玩家未就座';
        const gs = g.seats[gi];
        if (!gs.pid) return gs.claimable ? null : '該玩家未就座';
        const old = gs.pid;
        const wasHost = old === room.hostPid;
        standUp(room, old);
        gs.pid = null;
        gs.claimable = true;
        if (room.watchers) delete room.watchers[old];
        if (wasHost) pickNextHost(room, old);
        return null;
      }
      const target = room.seats.find(p => p && p.id === id);
      if (!target) return '該玩家未就座';
      const wasHost = target.pid === room.hostPid;
      standUp(room, target.pid);
      if (wasHost) pickNextHost(room, target.pid);
      return null;
    }
    case 'ready': {
      const p = findPlayer(room, pid); if (!p) return '請先就座';
      if (isHost) return '房主無需準備';
      p.ready = !!data.ready;
      return null;
    }
    case 'kick': {
      if (!isHost) return '只有房主可以踢人';
      if (g && g.phase !== 'end') return '遊戲進行中';
      const p = seated(room).find(x => x.id === data.id) || null;
      // also unseated members? we only track seated + members set
      const pidK = p ? p.pid : null;
      if (!pidK || pidK === pid) return '無效玩家';
      standUp(room, pidK); room.members.delete(pidK); pidRoom.delete(pidK);
      for (const s of io.sockets.sockets.values()) if (s.data.pid === pidK) { s.leave(room.code); s.data.room = null; s.emit('kicked'); }
      return null;
    }
    case 'transfer': {
      if (!isHost) return '只有房主可以轉讓';
      if (g && g.phase !== 'end') return '遊戲進行中';
      const p = seated(room).find(x => x.id === data.id);
      if (!p) return '對方必須已就座';
      room.hostPid = p.pid; p.ready = false;
      const pin = discovery.get(room.code);
      if (pin) discovery.set(room.code, { ...pin, hostPid: p.pid });
      room.lastEvent = { seq: ++room.eventSeq, type: 'host', id: p.id, name: p.name };
      return null;
    }
    case 'seize': {
      // Client flags are ignored. Only the verified GM account can take host,
      // including as a spectator and while a game is in progress.
      if (!member) return '你不在房間中';
      const u = await db.getUser(pid);
      if (!db.isGM(u)) return '你沒有搶房主的權限';
      if (room.hostPid === pid) return null;
      room.hostPid = pid;
      const seatedMe = findPlayer(room, pid);
      if (seatedMe) seatedMe.ready = false;
      const pin = discovery.get(room.code);
      if (pin) discovery.set(room.code, { ...pin, hostPid: pid });
      let name = seatedMe && seatedMe.name;
      if (!name && room.watchers && room.watchers[pid]) name = room.watchers[pid].name;
      if (!name) { for (const s of io.sockets.sockets.values()) if (s.data.pid === pid && s.data.name) { name = s.data.name; break; } }
      if (!name && u && u.name) name = u.name;
      room.lastEvent = { seq: ++room.eventSeq, type: 'host', id: pubId(pid), name: name || '騎士' };
      return null;
    }
    case 'dissolve': {
      if (!isHost) return '只有房主可以解散房間';
      if (g && g.phase !== 'end') return '遊戲進行中，請先結束本局';
      for (const s of io.sockets.sockets.values()) if (s.data.room === room.code) { s.leave(room.code); s.data.room = null; s.emit('dissolved'); }
      for (const p of seated(room)) pidRoom.delete(p.pid);
      for (const mid of room.members) pidRoom.delete(mid);
      dropRoom(room.code);
      return 'dissolved';
    }
    case 'avoid': {
      if (g && g.phase !== 'end') return '遊戲進行中，下一局先可以改';
      room.avoid = room.avoid || {};
      const role = String((data && data.role) || '');
      if (!role) {
        delete room.avoid[pid];
        return null;
      }
      if (!ROLE_SIDE[role]) return '無效角色';
      const cards = await cardsOf(pid);
      if (cards <= 0) return '你沒有迴避卡';
      room.avoid[pid] = role;
      return null;
    }
    case 'start': {
      if (!isHost) return '只有房主可以開始';
      if (g && g.phase !== 'end') return '遊戲已開始';
      const e = await startGame(room);
      if (!e && room.game) {
        room.says = [];
        // An opted-in room stays searchable. Late arrivals join as spectators
        // and do not take a seat. The pin still expires if the host leaves.
        const pin = discovery.get(room.code);
        if (pin) pin.at = Date.now();
        room.game.vetoInv = {};
        for (const s of room.game.seats) { const c = await db.getVetoCards(s.pid).catch(() => 0); room.game.vetoInv[s.id] = c; vetoCache.set(s.pid, c); }
      }
      return e;
    }
    case 'endearly': {
      if (!isHost) return '只有房主可以提前結束';
      if (!g || g.phase === 'end') return '目前沒有進行中的遊戲';
      clearPhaseTimer(room);
      await endGame(room, 'none', '提前結束');
      return null;
    }
    case 'abort': {
      if (!isHost) return '只有房主可以結束';
      if (!g) return null;
      clearPhaseTimer(room);
      room.game = null; room.lastEvent = { seq: ++room.eventSeq, type: 'abort' };
      room.seats.forEach(p => { if (p) p.ready = false; });
      return null;
    }
    case 'lobby': {
      if (!isHost) return '只有房主可以操作';
      if (g && g.phase !== 'end') return '遊戲進行中';
      clearPhaseTimer(room);
      room.game = null; room.seats.forEach(p => { if (p) p.ready = false; });
      return null;
    }
    case 'password': {
      if (!isHost) return '只有房主可以設定房間密碼';
      if (g && g.phase !== 'end') return '遊戲進行中';
      const pin = String((data && data.pin) || '').replace(/\s/g, '');
      if (!pin) { delete room.pin; return null; }
      if (!/^\d{4}$/.test(pin)) return '房間密碼要 4 位數字';
      room.pin = pin;
      return null;
    }
    case 'cloth': {
      if (!isHost) return '只有房主可以換桌布';
      if (g && g.phase !== 'end') return '遊戲進行中';
      const cloth = String((data && data.cloth) || '');
      if (!cloth) { room.settings.cloth = ''; return null; }
      if (cloth !== 'neon' && cloth !== 'camelot') return '沒有這張桌布';
      const econ = await db.getEconomy(pid);
      if (!companions.ownsCloth(econ, cloth)) return '你未有這張桌布';
      room.settings.cloth = cloth;
      return null;
    }
    case 'hand': {
      if (voiceMode(room) !== 'hand' || !micMode(room)) return '而家唔係舉手控麥';
      if (!isSeatedPid(room, pid)) return '請先就座';
      room.hands = room.hands || {};
      const id = pubId(pid);
      if (data && data.up) {
        // Stage 4: at most 2 raises per player per discussion round.
        const key = raiseKey(room);
        if (!room.raiseCounts || room.raiseCounts.key !== key) room.raiseCounts = { key, counts: {} };
        const counts = room.raiseCounts.counts;
        if (room.hands[id]) return null;
        if ((counts[id] || 0) >= 2) return '每輪最多舉手兩次';
        counts[id] = (counts[id] || 0) + 1;
        room.hands[id] = true;
      } else { delete room.hands[id]; if (room.voiceGrant === id) revokeGrant(room); }
      return null;
    }
    case 'grant': {
      if (voiceMode(room) !== 'hand' || !micMode(room)) return '而家唔係舉手控麥';
      const leader = g && g.phase !== 'end' && g.seats[g.leader] ? g.seats[g.leader] : null;
      if (room.hostPid !== pid && !(leader && leader.pid === pid)) return '只有房主或隊長可以放麥';
      const id = String((data && data.id) || '');
      if (id && !(room.hands || {})[id]) return '請先舉手';
      revokeGrant(room);
      room.voiceGrant = id || null;
      if (id) { delete room.hands[id]; muteExcept(room, null); armGrantTimer(room); }
      return null;
    }
    case 'discover': {
      if (!isHost) return '只有房主可以公開房間';
      // Turning the listing off is allowed during a game. Turning it on still
      // waits for the lobby, and never depends on the microphone.
      if (!data.on) { clearDiscover(room); return null; }
      if (g && g.phase !== 'end') return '遊戲進行中不能公開搜尋';
      if (g) return '請先回到等待大廳再開啟搜尋';
      const c = coarseCoord(data.lat, data.lng);
      if (!c) return '位置不正確';
      publishDiscover(room, pid, c);
      return null;
    }
  }
  if (!g) return '遊戲未開始';
  const seatIdx = g.seats.findIndex(s => s.pid === pid); const seat = g.seats[seatIdx];
  if (!seat) return '你不在這局遊戲中';
  switch (type) {
    case 'floor': {
      if (!micMode(room) || g.phase !== 'team') return '現在沒有發言輪次';
      if (data.op === 'restart') {
        if (room.hostPid !== pid) return '只有房主可以重開發言';
        beginFloor(room);
        return null;
      }
      if (data.op === 'pause' || data.op === 'resume') {
        if (room.hostPid !== pid) return '只有房主可以暫停計時';
        const f = floors.get(room.code);
        if (!f || f.status !== 'speak' || !f.speaker) return '現在沒有發言輪次';
        if (Number(data.token) !== f.token) return null;
        return data.op === 'pause' ? pauseFloor(room) : resumeFloor(room);
      }
      if (data.op === 'skip') {
        if (room.hostPid !== pid) return '只有房主可以跳過發言';
        // Stage 4: in hand mode the current speaker is the grant holder.
        if (voiceMode(room) === 'hand') {
          if (!room.voiceGrant) return '依家冇人發言';
          revokeGrant(room);
          return null;
        }
        if (voiceMode(room) === 'open') return '自由麥沒有指定發言者';
        const f = floors.get(room.code);
        if (!f || f.status !== 'speak' || !f.speaker || f.key !== (g.gid + ':' + (g.discuss || 0))) return '現在沒有發言輪次';
        if (Number(data.token) !== f.token) return null;
        advanceFloor(room, f.token);
        return null;
      }
      if (data.op === 'add15') {
        // Stage 4 host control: ＋15 秒 — the current speaker in turn mode,
        // the grant holder in hand mode, the round clock in open mode.
        if (room.hostPid !== pid) return '只有房主可以加時';
        const mode = voiceMode(room);
        if (mode === 'turn') {
          const f = floors.get(room.code);
          if (!f || f.status !== 'speak' || !f.speaker || f.key !== (g.gid + ':' + (g.discuss || 0))) return '現在沒有發言輪次';
          if (Number(data.token) !== f.token) return null;
          return addFloorTime(room, 15000);
        }
        if (mode === 'hand') {
          if (!room.voiceGrant) return '依家冇人發言';
          rearmGrantTimer(room, Date.now() + Math.max(0, (room.voiceGrantDeadline || 0) - Date.now()) + 15000);
          return null;
        }
        if (!g.phaseEndsAt) return '無限時唔使加時';
        return extendPhaseTimer(room, 15000);
      }
      if (data.op === 'tovote') {
        // Stage 4 host control: 立即進入投票 — end the discussion at once so
        // the leader picks the team now (the vote itself follows the pick).
        if (room.hostPid !== pid) return '只有房主可以跳過討論';
        const f = floors.get(room.code);
        if (f && f.status === 'speak') finishSpeaking(room);
        revokeGrant(room);
        room.hands = {};
        clearPhaseTimer(room);
        g.phaseEndsAt = 0;
        return null;
      }
      if (data.op === 'end') {
        const f = floors.get(room.code);
        if (!f || f.status === 'select' || !f.speaker) return null;
        if (seat.id !== f.speaker) return '現在不是你的發言';
        if (Number(data.token) !== f.token) return null;
        if (f.paused) return '計時暫停中，請房主先繼續';
        advanceFloor(room, f.token);
        return null;
      }
      return '無效操作';
    }
    case 'propose': {
      if (g.phase !== 'team') return '現在不是組隊階段';
      if (seatIdx !== g.leader) return '只有隊長可以組隊';
      const need = TEAM_SIZES[g.n][g.round];
      const ids = Array.from(new Set(data.team || []));
      if (ids.length !== need || !ids.every(id => g.seats.some(s => s.id === id))) return `需要選擇 ${need} 位隊員`;
      const blocked = g.vetoBlocked[g.round] || [];
      if (ids.some(id => blocked.includes(id))) return '本輪被回避的玩家不能再入隊';
      if (micMode(room)) {
        // Stage 4: the speech gate follows the speaking mode. Turn mode
        // waits for the floor to finish; hand mode waits for the grant to
        // end; open mic never blocks the leader. (Before Stage 4 this
        // required a turn-mode floor in every mode, so hand / open rooms
        // could never propose at all.)
        const mode = voiceMode(room);
        if (mode === 'turn') {
          const f = floors.get(room.code);
          const key = g.gid + ':' + (g.discuss || 0);
          if (!f || f.status !== 'select' || f.key !== key) return '請先完成發言，再選擇隊伍';
        } else if (mode === 'hand') {
          if (room.voiceGrant) return '請先等發言結束，再選擇隊伍';
        }
      }
      g.team = ids; g.votes = {}; g.phase = 'vote';
      return null;
    }
    case 'veto': {
      if (!g.settings.veto) return '本局未啟用回避卡';
      if (g.phase !== 'vote') return '現在不是投票階段';
      if (!g.team.includes(seat.id)) return '你不在任務隊伍中';
      if (g.vetoUsed.includes(seat.id)) return '你本局已經用過回避卡';
      const left = await db.consumeVeto(pid);
      if (left < 0) return '你沒有回避卡（每贏一局可獲得 1 張）';
      vetoCache.set(pid, left); if (g.vetoInv) g.vetoInv[seat.id] = left;
      g.vetoUsed.push(seat.id);
      g.vetoBlocked[g.round] = (g.vetoBlocked[g.round] || []).concat(seat.id);
      room.lastEvent = { seq: ++room.eventSeq, type: 'veto', who: seat.id, name: seat.name, round: g.round };
      g.team = []; g.votes = {}; openDiscussion(g);
      return null;
    }
    case 'vote': {
      if (g.phase !== 'vote') return '現在不是投票階段';
      if (seat.id in g.votes) return '你已經投票';
      await castVote(room, seat, !!data.approve);
      return null;
    }
    case 'sword': {
      if (g.phase !== 'sword') return '現在不是授予王者之劍的階段';
      const proposer = g.rounds[g.round][g.rounds[g.round].length - 1];
      if (seat.id !== proposer.leader) return '只有本輪隊長可以授予王者之劍';
      const t = g.seats.find(s => s.id === data.id);
      if (!t || !g.team.includes(t.id) || t.id === seat.id) return '必須交給隊伍中的另一位隊員';
      g.sword = t.id; g.phase = 'quest'; g.questVotes = {};
      return null;
    }
    case 'quest': {
      if (g.phase !== 'quest') return '現在不是任務階段';
      if (!g.team.includes(seat.id)) return '你不在任務隊伍中';
      if (seat.id in g.questVotes) return '你已經出過任務卡';
      const play = normalizeQuestPlay(seat.role, g.lanceSwitched, data);
      // Players who cannot play Failure do not get the card rewritten into
      // Success. The ballot stays uncounted. Magic is stored as a card.
      if (play.error) return play.error;
      await castQuest(room, seat, play.card);
      return null;
    }
    case 'swordflip': {
      if (g.phase !== 'swordflip') return '現在不是使用王者之劍的階段';
      if (seat.id !== g.sword) return '只有持劍者可以操作';
      if (data.skip) { g.swordFlipped = null; await finishQuest(room); return null; }
      const t = g.seats.find(s => s.id === data.id);
      if (!t || !g.team.includes(t.id) || t.id === seat.id) return '必須選擇隊伍中的另一位隊員';
      const original = g.questVotes[t.id];
      const shown = original === 'magic' ? 'magic' : !!original;
      g.questVotes[t.id] = original === 'magic' ? false : !original;
      g.swordFlipped = t.id;
      await finishQuest(room);
      if (room.lastEvent) room.lastEvent.swordPrivate = { holder: seat.id, target: t.id, original: shown };
      return null;
    }
    case 'lady': {
      if (g.phase !== 'lady') return '現在不是湖中仙女階段';
      if (g.ladyHold) return '查驗尚未完成';
      if (seatIdx !== g.lady) return '只有湖中仙女持有者可以查驗';
      const ti = g.seats.findIndex(s => s.id === data.id); const t = g.seats[ti];
      if (!t || t.pid === pid) return '無效目標';
      if (g.ladyUsed.includes(t.id)) return '此玩家已持有過湖中仙女，不能被查驗';
      let shown = shownFor(g, t.role);
      if (shown == null && t.role === 'liar') {
        lockLiarVeil(g);
        shown = 'evil';
      }
      if (shown == null) return '現在不能查驗';
      finishLady(room, seat.id, ti, shown);
      return null;
    }
    case 'veil': {
      if (!seat || seat.role !== 'liar') return '只有騙子可以選擇';
      if (!g.liarVeil || g.liarVeil.locked || g.round !== 0) return '現在不能再選擇';
      const side = data && (data.side === 'good' || data.side === 'evil') ? data.side : null;
      if (!side) return '請選擇要顯示的結果';
      g.liarVeil.side = side;
      if (g.phase === 'pastor' && g.pastor && g.pastor.targetId === seat.id) {
        g.pastor.pending = false;
        g.pastor.side = side;
      }
      return null;
    }
    case 'pastorack': {
      if (!g || g.phase !== 'pastor') return '現在不是牧師查驗';
      const pastor = g.seats.find(s => s.role === 'pastor');
      if (!pastor || pastor.id !== seat.id) return '只有牧師可以繼續';
      if (!g.pastor || g.pastor.pending || !g.pastor.side) return '查驗尚未完成';
      leavePastor(room);
      return null;
    }
    case 'earlyassassin': {
      if (!g || ['end', 'assassin'].includes(g.phase)) return '現在不能提前刺殺';
      if (!assassinActor(g.seats) || assassinActor(g.seats).id !== seat.id) return '只有負責刺殺的人可以提前刺殺';
      g.earlyAssassin = true; g.team = []; g.votes = {}; g.questVotes = {}; g.sword = null;
      openAssassin(g);
      room.lastEvent = { seq: ++room.eventSeq, type: 'earlyassassin', name: seat.name, hunt: g.servantHunt === 'choose' };
      return null;
    }
    case 'identify': {
      if (g.phase !== 'assassin') return '現在不是刺殺階段';
      if (g.servantHunt !== 'choose') return '現在不能指認不忠僕從';
      if (seat.role !== 'assassin') return '只有刺客可以指認不忠僕從';
      const t = g.seats.find(s => s.id === data.id);
      if (!t || t.pid === pid) return '無效目標';
      g.servantHunt = 'kill';
      if (t.role === 'unfaithful') {
        g.identifyResult = 'hit';
        g.defectorId = t.id;
        room.lastEvent = { seq: ++room.eventSeq, type: 'identify', hit: true, id: t.id, name: t.name };
      } else {
        g.identifyResult = 'miss';
        g.defectorId = null;
        room.lastEvent = { seq: ++room.eventSeq, type: 'identify', hit: false };
      }
      return null;
    }
    case 'skipidentify': {
      if (g.phase !== 'assassin') return '現在不是刺殺階段';
      if (g.servantHunt !== 'choose') return '現在不能跳過指認';
      if (seat.role !== 'assassin') return '只有刺客可以跳過指認';
      g.servantHunt = 'kill';
      g.identifyResult = 'skip';
      g.defectorId = null;
      room.lastEvent = { seq: ++room.eventSeq, type: 'identify', hit: false, skipped: true };
      return null;
    }
    case 'assassinate': {
      if (g.phase !== 'assassin') return '現在不是刺殺階段';
      if (g.servantHunt === 'choose') return '請先指認不忠僕從，或跳過指認';
      const byServant = !!(g.defectorId && g.defectorId === seat.id);
      if (g.identifyResult === 'hit') {
        if (!byServant) return '指認正確，改由不忠僕從開刀';
      } else if (!assassinActor(g.seats) || assassinActor(g.seats).id !== seat.id) return '只有負責刺殺的人可以刺殺';
      const t = g.seats.find(s => s.id === data.id);
      if (!t || t.pid === pid) return '無效目標';
      g.assassinTarget = t.id;
      g.assassinBy = byServant ? 'unfaithful' : 'assassin';
      const pre = g.earlyAssassin ? '提前刺殺：' : '';
      if (byServant) {
        if (t.role === 'merlin') await endGame(room, 'evil', `${pre}不忠僕從不參與討論，直接刺中梅林（${t.name}），壞人${g.earlyAssassin ? '' : '逆轉'}勝利`);
        else await endGame(room, 'good', `${pre}不忠僕從不參與討論，直接開刀但刺錯了（${t.name} 不是梅林），好人勝利`);
      } else {
        const knife = seat.role === 'morgana' ? '莫甘娜' : '刺客';
        if (t.role === 'merlin') await endGame(room, 'evil', `${pre}${knife}刺中梅林（${t.name}），壞人${g.earlyAssassin ? '' : '逆轉'}勝利`);
        else await endGame(room, 'good', `${pre}${knife}刺錯了（${t.name} 不是梅林），好人勝利`);
      }
      return null;
    }
  }
  return '未知操作';
}

async function finishQuest(room) {
  const g = room.game;
  const resolved = resolveQuest(Object.values(g.questVotes), g.n, g.round);
  const rec = { success: resolved.success, fails: resolved.fails, team: g.team.slice(), sword: g.sword, flipped: g.swordFlipped };
  if (resolved.magic) { rec.magic = resolved.magic; rec.baseSuccess = resolved.baseSuccess; rec.magicFlip = resolved.magicFlip; }
  g.quests[g.round] = rec;
  const qev = { type: 'quest', round: g.round, success: resolved.success, fails: resolved.fails, size: g.team.length, flipped: g.swordFlipped };
  if (resolved.magic) { qev.magic = resolved.magic; qev.baseSuccess = resolved.baseSuccess; qev.magicFlip = resolved.magicFlip; }
  room.lastEvent = { seq: ++room.eventSeq, ...qev };
  g.questVotes = {}; g.votes = {}; g.team = []; g.sword = null; g.swordFlipped = null;
  await afterQuest(room, qev);
}

function pastorClient(g) {
  if (!g || !g.pastor) return null;
  const row = { targetId: g.pastor.targetId, pending: !!g.pastor.pending, self: !!g.pastor.self };
  if (!g.pastor.pending && (g.pastor.side === 'good' || g.pastor.side === 'evil')) row.side = g.pastor.side;
  return row;
}
function veilClient(g, seat) {
  if (!g || !seat || seat.role !== 'liar' || !g.liarVeil) return undefined;
  const open = !g.liarVeil.locked && g.round === 0;
  const row = { open, locked: !open };
  if (g.liarVeil.side === 'good' || g.liarVeil.side === 'evil') row.side = g.liarVeil.side;
  return row;
}
function viewFor(room, pid) {
  const meSeated = findPlayer(room, pid);
  const held = room.game && room.game.seats.find(s => s.pid === pid);
  const specs = spectatorList(room);
  const preset = presetRoles(room.capacity, room.settings);
  const readyN = seated(room).filter(p => p.ready || p.pid === room.hostPid).length;
  const v = {
    code: room.code, hostId: pubId(room.hostPid), meId: held ? held.id : pubId(pid), isHost: room.hostPid === pid,
    discovering: room.hostPid === pid && discovery.has(room.code),
    settings: ((s) => { const o = Object.assign({}, s || {}); delete o.pin; return o; })(room.settings), lastEvent: room.lastEvent ? (({ swordPrivate, ...rest }) => rest)(room.lastEvent) : null,
    capacity: room.capacity, seated: seated(room).length, readyCount: readyN,
    mySeat: meSeated ? findSeat(room, pid) + 1 : null, myVetoCards: vetoCache.has(pid) ? vetoCache.get(pid) : null,
    myAvoid: (room.avoid && room.avoid[pid]) || null,
    myAvoidResult: (room.avoidResult && room.avoidResult[pid]) || null,
    spectating: !isSeatedPid(room, pid), spectators: specs,
    seats: room.seats.map((p, i) => p ? { ...pubPlayer({ ...p, seat: i + 1 }), online: playerOnline(room, p.pid), ...(playerReconnecting(room, p.pid) ? { reconnecting: true } : {}), isHost: p.pid === room.hostPid } : { empty: true, seat: i + 1 }),
    floor: floorView(room),
    says: publicSays(room),
    locked: !!room.pin,
    bubbles: companions.publicRoomSlice(room).bubbles,
    hands: Object.keys(room.hands || {}),
    voiceGrant: room.voiceGrant || null,
    grant: grantView(room),
    raiseCounts: currentRaiseCounts(room),
    preset, teamSizes: TEAM_SIZES[room.capacity], evilCount: EVIL_COUNT[room.capacity],
    game: null,
  };
  const g = room.game;
  if (g) {
    const seat = g.seats.find(s => s.pid === pid);
    const ended = g.phase === 'end';
    const isPlayer = !!seat;
    // Spectators never receive hidden role info; mid-game evil reveal is players only; full roles at game end (public replay)
    const revealEvil = g.phase === 'assassin' && isPlayer;
    const actor = assassinActor(g.seats);
    v.game = {
      gid: g.gid, n: g.n, phase: g.phase, phaseEndsAt: g.phaseEndsAt || 0, earlyAssassin: !!g.earlyAssassin, round: g.round, leaderId: g.seats[g.leader].id, rejects: g.rejects,
      teamSizes: TEAM_SIZES[g.n], twoFailRound: g.n >= 7 ? 3 : -1, settings: g.settings,
      seats: g.seats.map((s, i) => ({
        seat: i + 1,
        id: s.id, name: s.name, avatar: s.avatar, bg: s.bg, fx: s.fx, pendant: s.pendant,
        ...(s.badge ? { badge: true } : {}),
        ...(s.spotlight ? { spotlight: true } : {}),
        photoUrl: s.avatar === 'photo' ? `/api/avatar/${s.id}?v=${s.pv || 0}` : `/img/av/${s.avatar || 'fox'}.webp`,
        online: playerOnline(room, s.pid),
        ...(playerReconnecting(room, s.pid) ? { reconnecting: true } : {}),
        claimable: s.claimable ? true : undefined,
        pet: companions.publicPet(s.pet) || undefined,
        speechFrame: s.speechFrame ? true : undefined,
        frame: companions.FRAMES.includes(s.frame) ? s.frame : undefined,
        role: ended ? s.role : undefined,
        side: ended ? currentSide(s.role, g.lanceSwitched) : undefined,
        winsWith: ended ? outcomeSide(s.role, g.lanceSwitched) : undefined,
        evil: (revealEvil && currentSide(s.role, g.lanceSwitched) === 'evil' && s.role !== 'oberon') ? true : undefined,
        assassin: revealEvil && actor && s.id === actor.id ? true : undefined,
      })),
      team: g.team, voted: Object.keys(g.votes), questDone: Object.keys(g.questVotes).length,
      quests: g.quests.map(q => q ? { success: q.success, fails: q.fails, team: q.team, sword: q.sword, ...(q.magic ? { magic: q.magic, baseSuccess: q.baseSuccess, magicFlip: !!q.magicFlip } : {}) } : null),
      rounds: g.rounds, winner: g.winner, reason: g.reason, assassinTarget: g.assassinTarget,
      assassinBy: ended ? (g.assassinBy || null) : undefined,
      servantHunt: g.servantHunt || null, identifyResult: g.identifyResult || null, defectorId: g.defectorId || null,
      ladyId: g.lady >= 0 ? g.seats[g.lady].id : null, ladyUsed: g.ladyUsed, ladyStartId: g.ladyStartId || null,
      // Mid-game the public chain is only who passed 湖中仙女 to whom. The alignment
      // stays on the inspector's own entry so they can reopen it; spectators and
      // every other player get no side field. After the game ends, roles are public.
      ladyLog: g.ladyLog.map(l => {
        const row = { round: l.round, holder: l.holder, target: l.target };
        if (ended || (isPlayer && seat && l.holder === seat.id)) row.side = l.side;
        return row;
      }),
      sword: g.sword, lanceSwitched: ended ? g.lanceSwitched : undefined, lanceLog: g.lanceLog,
      scores: ended ? g.scores : undefined, mvp: ended ? g.mvp : undefined, runnerUp: ended ? g.runnerUp : undefined, highlights: ended ? g.highlights : undefined,
      petRewards: ended ? (g.petRewards || []).map(r => Object.assign({ id: r.id }, companions.publicGrant(r))) : undefined,
      startedAt: ended ? g.startedAt : undefined, endedAt: ended ? g.endedAt : undefined,
      review: ended ? (g.review || buildReview({
        players: g.seats.map((s, i) => ({ ...s, seat: i + 1, role: ended ? s.role : undefined, name: s.name, id: s.id })),
        quests: g.quests, rounds: g.rounds, ladyLog: g.ladyLog, ladyStartId: g.ladyStartId, ladyUsed: g.ladyUsed,
        settings: g.settings, winner: g.winner,
      })) : undefined,
      vetoUsed: g.vetoUsed, vetoBlocked: g.vetoBlocked[g.round] || [],
      me: seat ? {
        role: seat.role, side: currentSide(seat.role, g.lanceSwitched), roleName: ROLE_NAME[seat.role],
        knows: knowledge(g.seats, seat, g.lanceSwitched),
        voted: seat.id in g.votes, myVote: g.votes[seat.id], questSubmitted: seat.id in g.questVotes,
        canFail: isSorcerer(seat.role) ? false : canPlayFail(seat.role, g.lanceSwitched),
        canMagic: isSorcerer(seat.role),
        canAssassinate: !!(actor && actor.id === seat.id),
        pastorCheck: seat.role === 'pastor' ? pastorClient(g) : undefined,
        veil: veilClient(g, seat),
        ladyPending: g.ladyHold && g.ladyHold.holderId === seat.id ? { targetId: g.ladyHold.targetId } : undefined,
        hasVeto: !!(g.settings.veto && !g.vetoUsed.includes(seat.id) && (g.vetoInv ? g.vetoInv[seat.id] > 0 : true)),
        vetoCards: g.vetoInv ? g.vetoInv[seat.id] : vetoCache.get(pid),
        swordPrivate: room.lastEvent && room.lastEvent.swordPrivate && room.lastEvent.swordPrivate.holder === seat.id ? room.lastEvent.swordPrivate : undefined,
      } : null,
    };
  }
  return v;
}

const persistT = new Map();
function memberList(room) {
  const raw = room && room.members;
  if (!raw) return [];
  const list = raw instanceof Set || Array.isArray(raw) ? [...raw] : (typeof raw === 'object' ? Object.values(raw) : []);
  return list.filter(pid => typeof pid === 'string' && pid.length >= 8);
}
function roomSnapshot(room) {
  return JSON.parse(JSON.stringify({ ...room, members: memberList(room) }));
}
function persistRoom(room) {
  if (persistT.has(room.code)) return;
  persistT.set(room.code, setTimeout(() => {
    persistT.delete(room.code);
    if (!rooms.has(room.code)) return;
    db.saveRoom(room.code, roomSnapshot(room)).catch(e => console.error('saveRoom', e.message));
  }, 600));
}
function forgetPid(code, pid) { if (pid && pidRoom.get(pid) === code) pidRoom.delete(pid); }
function dropRoom(code) {
  const room = rooms.get(code);
  if (room) {
    clearPhaseTimer(room);
    clearGrantTimer(room);
    for (const k of [...reconnectTimers.keys()]) if (k.startsWith(code + ':')) { clearTimeout(reconnectTimers.get(k)); reconnectTimers.delete(k); }
    for (const pid of memberList(room)) forgetPid(code, pid);
    for (const p of room.seats || []) if (p) forgetPid(code, p.pid);
    if (room.game && room.game.seats) for (const s of room.game.seats) if (s) forgetPid(code, s.pid);
  }
  const f = floors.get(code);
  if (f) clearTimeout(f.timer);
  floors.delete(code);
  presenceGone.delete(code);
  const vm = voicePub.get(code);
  if (vm) { for (const pid of vm.keys()) io.to(code).emit('voice:gone', { id: pubId(pid) }); voicePub.delete(code); }
  discovery.delete(code);
  rooms.delete(code); clearTimeout(persistT.get(code)); persistT.delete(code);
  db.deleteRoom(code).catch(() => {});
}
function reviveRoom(raw) {
  let d = raw;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return null; } }
  if (!d || typeof d !== 'object' || !d.code) return null;
  const seats = Array.isArray(d.seats) ? d.seats : [];
  const room = { ...d, seats, members: new Set(memberList(d)) };
  for (const p of seats) if (p && p.pid) room.members.add(p.pid);
  if (room.game && Array.isArray(room.game.seats)) for (const s of room.game.seats) if (s && s.pid) room.members.add(s.pid);
  if (room.watchers && typeof room.watchers === 'object') {
    for (const pid of room.members) if (isSeatedPid(room, pid)) delete room.watchers[pid];
  } else room.watchers = {};
  // A restored mid-game room lost its live timer in the restart: drop the
  // stale key/deadline so armPhaseTimer starts a fresh phase clock.
  if (room.game) { delete room.game._timedKey; room.game.phaseEndsAt = 0; }
  // Stage 4: a restored room also lost its live grant timer — drop the stale
  // grant and raised hands rather than letting a dead mic stay open.
  room.voiceGrant = null; room.voiceGrantDeadline = 0; room.hands = {};
  return room;
}
async function restoreRooms() {
  try {
    for (const raw of await db.loadRooms()) {
      const room = reviveRoom(raw);
      if (!room || rooms.has(room.code)) continue;
      rooms.set(room.code, room);
      adoptDiscover(room);
      for (const pid of room.members) pidRoom.set(pid, room.code);
      if (room.game) armPhaseTimer(room);
      // Stage 2: a restart is a mass disconnect. Seated players get the
      // same 45s reconnect window; anyone who does not come back is
      // released, and a confirmed-gone player's pending vote / quest card
      // defaults at the grace check. Reconnecting clients say hello within
      // seconds and clear all of this via markOnline.
      for (const pid of [...room.members]) if (isSeatedPid(room, pid)) markMaybeOffline(room, pid);
    }
    if (rooms.size) console.log('restored rooms:', rooms.size);
  } catch (e) { console.error('restoreRooms', e.message); }
}
const bcastPending = new Set();
// per-socket state diff: first push is full; later pushes carry only changed top-level keys
// (and changed sub-keys of `game`), marked with __d so the client merges them.
function stateDiff(s, v) {
  const prev = s.data.sent; const next = {}; for (const k in v) next[k] = k === 'game' && v.game ? null : JSON.stringify(v[k]);
  const gNext = {}; if (v.game) for (const k in v.game) gNext[k] = JSON.stringify(v.game[k]);
  if (!s.handshake.query || s.handshake.query.diff !== '1') { const j = JSON.stringify(v); if (j === s.data.lastJ) return null; s.data.lastJ = j; return v; }
  if (!prev || prev.code !== v.code) { s.data.sent = { code: v.code, top: next, game: v.game ? gNext : null }; return v; }
  const out = { __d: 1, code: v.code }; let n = 0;
  for (const k in v) { if (k === 'game') continue; if (prev.top[k] !== next[k]) { out[k] = v[k]; n++; } }
  const rm = Object.keys(prev.top).filter(k => !(k in v)); if (rm.length) { out.__r = rm; n++; }
  if (!v.game) { if (prev.game) { out.game = null; n++; } }
  else if (!prev.game) { out.game = v.game; n++; }
  else { const gp = {}; let gn = 0; for (const k in v.game) if (prev.game[k] !== gNext[k]) { gp[k] = v.game[k]; gn++; }
    const grm = Object.keys(prev.game).filter(k => !(k in v.game)); if (grm.length) { gp.__r = grm; gn++; }
    if (gn) { out.__g = gp; n++; } }
  s.data.sent = { code: v.code, top: next, game: v.game ? gNext : null };
  return n ? out : null;
}
function broadcast(room) {
  // coalesce bursts of updates in the same tick into one state push per socket
  if (!rooms.has(room.code) || bcastPending.has(room.code)) return;
  bcastPending.add(room.code);
  setImmediate(() => {
    bcastPending.delete(room.code);
    if (!rooms.has(room.code)) return;
    room.touched = Date.now(); persistRoom(room);
    touchDiscovery(room);
    for (const s of io.sockets.sockets.values()) if (s.data.room === room.code) {
      const v = viewFor(room, s.data.pid);
      const d = stateDiff(s, v); if (d) s.emit('state', d); // only changed keys after the first full push

    }
  });
}

function leaveCurrent(socket, pid, removeFromLobby) {
  const code = pidRoom.get(pid); if (!code) return;
  const room = rooms.get(code);
  if (!room) { pidRoom.delete(pid); if (socket) socket.data.room = null; return; }
  const live = room.game && room.game.phase !== 'end';
  const keepSeat = !!(removeFromLobby && live && isSeatedPid(room, pid));
  if (removeFromLobby && !keepSeat) {
    standUp(room, pid); room.members.delete(pid); pidRoom.delete(pid);
    if (room.watchers) delete room.watchers[pid];
    if (room.hostPid === pid) pickNextHost(room, pid);
    if (!room.members.size && !seated(room).length) dropRoom(code);
  }
  if (socket) { socket.leave(code); if (socket.data.room === code) socket.data.room = null; }
  if (rooms.has(code)) broadcast(room);
}
// Give up a reserved mid-game seat. The role stays on the seat for someone else;
// this player is no longer a member and can open or join another room.
function abandonSeat(room, pid) {
  const g = room.game;
  const live = g && g.phase !== 'end';
  if (live && Array.isArray(g.seats)) {
    const gs = g.seats.find(s => s && s.pid === pid);
    if (gs) { gs.pid = null; gs.claimable = true; }
  }
  const wasHost = room.hostPid === pid;
  standUp(room, pid);
  if (room.watchers) delete room.watchers[pid];
  room.members.delete(pid);
  if (pidRoom.get(pid) === room.code) pidRoom.delete(pid);
  if (wasHost) pickNextHost(room, pid);
  if (!room.members.size && !seated(room).length) dropRoom(room.code);
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' }, pingInterval: 20000, pingTimeout: 25000, perMessageDeflate: { threshold: 1024 } });
app.use((req, res, next) => { // Server-Timing: app processing time (excludes network), visible in devtools / curl
  if (!req.path.startsWith('/api/') && req.path !== '/healthz') return next();
  const t0 = process.hrtime.bigint(); const wh = res.writeHead;
  res.writeHead = function (...a) { try { res.setHeader('Server-Timing', `app;dur=${(Number(process.hrtime.bigint() - t0) / 1e6).toFixed(1)}`); } catch (e) {} return wh.apply(this, a); };
  next();
});
app.use(require('compression')());
// Raw body, before JSON parsing, so the Stripe signature can be checked.
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  const checked = support.readWebhook(req.body, req.headers['stripe-signature']);
  if (checked.status !== 200) return res.status(checked.status).json({ error: checked.error });
  const decision = support.decideEvent(checked.event);
  if (!decision.grant) return res.json({ received: true, granted: false });
  try {
    const result = await db.grantSupport(decision.userId, decision.ref, checked.event && checked.event.id);
    if (!result || result.missing) return res.json({ received: true, granted: false });
    if (result.owned) paintSupport(decision.userId, result.owned);
    res.json({ received: true, granted: !result.duplicate && result.added.length > 0 });
  } catch (e) {
    console.error('support grant failed');
    res.status(500).json({ error: '暫時未能記錄' });
  }
});
app.use(express.json({ limit: '2mb' }));
app.get(['/privacy', '/terms'], (req, res) => res.set('Cache-Control', 'public, max-age=600').sendFile(path.join(__dirname, 'public', req.path.slice(1) + '.html')));
app.get('/healthz', (req, res) => res.set('Cache-Control', 'no-store').send('ok'));
app.get('/vendor/socket.io.min.js', (req, res) => res.set('Cache-Control', 'public, max-age=604800').sendFile(path.join(__dirname, 'node_modules/socket.io-client/dist/socket.io.min.js')));
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, file) {
    if (/\.html?$/.test(file) || /manifest\.webmanifest$/.test(file)) res.set('Cache-Control', 'no-cache');
    else if (/[\\/]img[\\/]/.test(file)) res.set('Cache-Control', 'public, max-age=2592000');
    else res.set('Cache-Control', 'public, max-age=604800'); // app.js / style.css are versioned with ?v=
  },
}));

function bearer(req) {
  const h = req.headers.authorization || '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  if (m) return m[1].trim();
  return req.query.token || req.body && req.body.token || '';
}
async function authUser(req, res, next) {
  const u = await db.getUserByToken(bearer(req)) || (req.query.pid && (await db.getUser(req.query.pid) || await db.getUserByGuestKey(String(req.query.pid))));
  if (!u) return res.status(401).json({ error: '請先登入' });
  req.user = await db.ensureSupportFrames(u); next();
}

app.get('/healthz', (req, res) => res.json({ ok: true, rooms: rooms.size, db: db.mode() }));
app.get('/api/qr', async (req, res) => {
  try {
    const svg = await QRCode.toString(String(req.query.text || '').slice(0, 300), { type: 'svg', margin: 1, width: 240, color: { dark: '#1f2937', light: '#ffffff' } });
    res.type('image/svg+xml').send(svg);
  } catch (e) { res.status(400).end(); }
});

app.post('/api/auth/guest', async (req, res) => {
  try {
    const guestKey = String((req.body && req.body.guestKey) || '').trim();
    const userId = String((req.body && (req.body.userId || req.body.pid)) || '').trim();
    const keys = [userId, guestKey].filter(k => k.length >= 8 && k.length <= 80);
    if (!keys.length) return res.status(400).json({ error: '無效身份' });
    const profile = req.body.profile || {};
    const known = await resolveIdentity(keys);
    const u = known || await db.createGuest({
      guestKey: guestKey || keys[0], name: cleanName(profile.name), avatar: cleanAvatar(profile.avatar),
      bg: cleanBg(profile.bg), fx: cleanFx(profile.fx), pendant: cleanPendant(profile.pendant), skins: profile.skins || {},
    });
    const token = await db.createSession(u.id);
    const stats = await db.getStats(u.id);
    const ready = await db.ensureSupportFrames(u);
    res.json({ token, user: db.pubUser(ready), stats });
  } catch (e) { console.error(e); res.status(500).json({ error: '伺服器錯誤' }); }
});
app.post('/api/auth/register', async (req, res) => {
  try {
    let u = await db.getUserByToken(bearer(req));
    if (!u) {
      const guestKey = String(req.body.guestKey || crypto.randomUUID());
      u = await db.createGuest({ guestKey, name: cleanName(req.body.name) });
    }
    // Capture before registerOrUpgrade: in json mode it mutates the same
    // user object in place, so checking u.username afterwards would always
    // see the new name and the bonus would never pay.
    const hadUsername = !!u.username;
    const upd = await db.registerOrUpgrade(u, req.body.username, req.body.password);
    // First-time registration pays the one-time +2000 bonus (starter 2500 +
    // bonus 2000 = 4500). A username/password change pays nothing: the
    // user already had a username, and grantRegistrationBonus is idempotent.
    if (!hadUsername) await db.grantRegistrationBonus(upd.id);
    const token = await db.createSession(upd.id);
    const ready = await db.ensureSupportFrames(upd);
    res.json({ token, user: db.pubUser(ready), stats: await db.getStats(ready.id) });
  } catch (e) { res.status(400).json({ error: e.message || '註冊失敗' }); }
});
app.post('/api/auth/login', async (req, res) => {
  try {
    const u = await db.verifyLogin(req.body.username, req.body.password);
    if (!u) return res.status(401).json({ error: '帳號或密碼不正確' });
    // Backfill: an account registered before the +2000 bonus existed gets
    // it once, the first time it logs in. Already-paid accounts are
    // skipped by the regBonus flag; guests never reach this endpoint.
    await db.backfillRegistrationBonus(u.id);
    const token = await db.createSession(u.id);
    const ready = await db.ensureSupportFrames(u);
    res.json({ token, user: db.pubUser(ready), stats: await db.getStats(ready.id) });
  } catch (e) { res.status(400).json({ error: e.message || '登入失敗' }); }
});
app.post('/api/auth/logout', async (req, res) => { await db.deleteSession(bearer(req)); res.json({ ok: true }); });
app.get('/api/me', authUser, async (req, res) => {
  // Session restore is the catch-all for the registration-bonus backfill:
  // a long-lived session may never hit /login or Google again, so a
  // pre-bonus registered account gets its one-time +2000 here instead.
  // Already-paid accounts and guests are skipped inside the backfill.
  await db.backfillRegistrationBonus(req.user.id);
  res.json({ user: db.pubUser(req.user), stats: await db.getStats(req.user.id) });
});
app.get('/api/companions', authUser, async (req, res) => {
  const econ = await db.getEconomy(req.user.id);
  res.set('Cache-Control', 'no-store').json(companions.clientView(econ, db.isGM(req.user)));
});
app.post('/api/companions', authUser, async (req, res) => {
  const op = String((req.body && req.body.op) || '');
  const body = req.body || {};
  try {
    const out = await db.withEconomy(req.user.id, async () => {
      const econ = await db.getEconomy(req.user.id);
      const ctx = { now: Date.now(), rng: Math.random, gm: db.isGM(req.user), vetoCards: await db.getVetoCards(req.user.id) };
      const r = companions.apply(econ, op, body, ctx);
      if (r.error) return r;
      if (r.result && r.result.vetoCard) {
        const left = await db.addVeto(req.user.id, r.result.vetoCard);
        vetoCache.set(req.user.id, left);
      }
      await db.saveEconomy(req.user.id, r.state);
      return r;
    });
    if (out.error) return res.status(400).json({ error: out.error });
    await refreshCompanion(req.user.id);
    res.set('Cache-Control', 'no-store').json({ ok: true, vetoCards: vetoCache.get(req.user.id), result: out.result, ...companions.clientView(out.state, db.isGM(req.user)) });
  } catch (e) {
    console.error('companions', e.message);
    res.status(400).json({ error: '未能完成' });
  }
});
// ---- account backup / restore （恢復或備份數據） ----
// Export is a JSON snapshot of this account's restorable state: profile
// cosmetics, economy, pets, backpack and owned cosmetics. It never contains
// a password hash, token, Google id, email or GM flag (see backup.js).
app.get('/api/account/export', authUser, async (req, res) => {
  try {
    const gm = db.isGM(req.user);
    const econ = await db.getEconomy(req.user.id);
    const stats = await db.getStats(req.user.id);
    const storedVeto = req.user.veto_cards == null ? 1 : req.user.veto_cards;
    res.set('Cache-Control', 'no-store').json(backup.buildExport({ user: req.user, econ, vetoCards: storedVeto, stats, gm }));
  } catch (e) { console.error('backup export', e.message); res.status(500).json({ error: '未能匯出備份' }); }
});
// Import a backup file. Without { apply: true } this only validates the
// file and returns the summary of what would be restored (preview);
// nothing is written. With apply, the validated snapshot overwrites this
// account's restorable state. The file can only ever affect the
// authenticated user's own account: the user id comes from authUser, never
// from the file. Game history / stats / support entitlements are never
// touched by a restore.
app.post('/api/account/import', authUser, async (req, res) => {
  try {
    const body = req.body || {};
    const doc = body.doc !== undefined ? body.doc : body;
    const checked = backup.validateImport(doc);
    if (!checked.ok) return res.status(400).json({ error: checked.error });
    const gm = db.isGM(req.user);
    const cur = await db.getEconomy(req.user.id);
    const merged = backup.mergeEconomy(cur, checked.data.economy, gm);
    // Profile: only the fields present in the file change. The same
    // unlock enforcement as saving a profile applies (support cosmetics
    // stay locked without a verified webhook, ladder unlocks stay).
    const p = checked.data.profile || {};
    const prof = {};
    if (p.name != null) prof.name = cleanName(p.name);
    if (p.avatar != null) prof.avatar = cleanAvatar(p.avatar);
    if (p.bg != null) prof.bg = cleanBg(p.bg);
    if (p.fx != null) prof.fx = cleanFx(p.fx);
    if (p.pendant != null) prof.pendant = cleanPendant(p.pendant);
    if (p.skins != null) prof.skins = p.skins;
    const lockErr = await enforceUnlocks(req.user, prof);
    if (lockErr) return res.status(403).json({ error: lockErr });
    const storedVeto = req.user.veto_cards == null ? 1 : req.user.veto_cards;
    const nextVeto = checked.data.economy && checked.data.economy.vetoCards != null ? checked.data.economy.vetoCards : storedVeto;
    const summary = backup.summarize({
      name: prof.name != null ? prof.name : req.user.name,
      avatar: prof.avatar != null ? prof.avatar : req.user.avatar,
      pendant: prof.pendant != null ? prof.pendant : req.user.pendant,
      econ: merged, vetoCards: nextVeto, gm, stats: await db.getStats(req.user.id),
    });
    if (!body.apply) return res.json({ ok: true, preview: true, summary });
    await db.withEconomy(req.user.id, async () => { await db.saveEconomy(req.user.id, merged); });
    if (Object.keys(prof).length) await db.updateUser(req.user.id, prof);
    await db.setVetoCards(req.user.id, nextVeto);
    res.json({ ok: true, applied: true, summary });
  } catch (e) { console.error('backup import', e.message); res.status(400).json({ error: '未能還原備份' }); }
});
// ---- account deletion (App Store 5.1.1(v)) + reports / blocks (1.2) ----
// Delete only the authenticated user's own account: the id comes from
// authUser, never from the request body. The GM account cannot be
// deleted this way (deleting it would lock out administration), and a
// user still in a live room must leave first (the client runs the
// normal leave flow before calling; this is the server-side re-check).
app.delete('/api/account', authUser, async (req, res) => {
  try {
    if (db.isGM(req.user)) return res.status(403).json({ error: 'GM 帳號不能刪除，請聯絡管理員處理' });
    const code = pidRoom.get(req.user.id);
    const room = code && rooms.get(code);
    if (room && room.members && room.members.has(req.user.id)) {
      return res.status(409).json({ error: '請先離開房間再刪除帳號' });
    }
    const gone = await db.deleteAccount(req.user.id);
    if (!gone) return res.status(404).json({ error: '帳號唔存在' });
    res.json({ ok: true });
  } catch (e) { console.error('account delete', e.message); res.status(500).json({ error: '未能刪除帳號' }); }
});
// Resolve a reported / blocked player (public seat id) to a user id and
// a display-name snapshot. Prefer the room the reporter names: the seat
// carries the live name. Fall back to scanning users by public id.
async function resolveReportTarget(targetPub, roomCode) {
  const code = String(roomCode || '').trim().toUpperCase();
  if (code) {
    const room = rooms.get(code);
    if (room) {
      const seat = (room.seats || []).find(s => s && s.id === targetPub);
      if (seat) return { id: seat.pid, name: seat.name || '' };
      if (room.watchers) {
        for (const [pid, w] of Object.entries(room.watchers)) {
          if (pubId(pid) === targetPub) return { id: pid, name: (w && w.name) || '' };
        }
      }
    }
  }
  return db.findUserByPub(targetPub);
}
app.post('/api/reports', authUser, async (req, res) => {
  try {
    const body = req.body || {};
    const target = String(body.target || '').trim();
    const reason = String(body.reason || '').trim();
    if (!target || !db.REPORT_REASONS.includes(reason)) return res.status(400).json({ error: '舉報資料唔啱' });
    const found = await resolveReportTarget(target, body.room);
    if (!found) return res.status(404).json({ error: '搵唔到呢位玩家' });
    const rep = await db.createReport({
      reporterId: req.user.id, targetPub: target, targetUserId: found.id,
      targetName: found.name, reason, note: body.note, room: body.room,
    });
    res.json({ ok: true, report: rep });
  } catch (e) { res.status(400).json({ error: e.message || '未能提交舉報' }); }
});
app.get('/api/blocks', authUser, async (req, res) => {
  res.set('Cache-Control', 'no-store').json({ blocked: await db.getBlocks(req.user.id) });
});
app.post('/api/blocks', authUser, async (req, res) => {
  try {
    const body = req.body || {};
    const target = String(body.target || '').trim();
    if (!target) return res.status(400).json({ error: '封鎖對象唔啱' });
    const found = await resolveReportTarget(target, body.room);
    if (!found) return res.status(404).json({ error: '搵唔到呢位玩家' });
    const b = await db.setBlock(req.user.id, target, found.id, found.name);
    res.json({ ok: true, blocked: b });
  } catch (e) { res.status(400).json({ error: e.message || '未能封鎖' }); }
});
app.delete('/api/blocks/:pub', authUser, async (req, res) => {
  const ok = await db.removeBlock(req.user.id, String(req.params.pub || ''));
  res.json({ ok, removed: ok });
});
// GM-only: read every report and mark it handled / dismissed. There is
// deliberately no ban action: the GM side only reads and marks done.
app.get('/api/gm/reports', authUser, async (req, res) => {
  if (!db.isGM(req.user)) return res.status(403).json({ error: '只有 GM 可以查看舉報' });
  res.set('Cache-Control', 'no-store').json({ reports: await db.listReports() });
});
app.post('/api/gm/reports/:id', authUser, async (req, res) => {
  if (!db.isGM(req.user)) return res.status(403).json({ error: '只有 GM 可以處理舉報' });
  try {
    const r = await db.setReportStatus(String(req.params.id || ''), String((req.body || {}).status || ''));
    if (!r) return res.status(404).json({ error: '搵唔到呢個舉報' });
    res.json({ ok: true, report: r });
  } catch (e) { res.status(400).json({ error: e.message || '未能更新舉報' }); }
});
app.get('/api/support', authUser, (req, res) => {
  const owned = db.parseBenefits(req.user);
  res.set('Cache-Control', 'no-store').json({
    currency: support.CURRENCY,
    unitAmount: support.UNIT_AMOUNT,
    label: support.LABEL,
    ready: support.checkoutAvailable(),
    benefits: support.CATALOG.map(b => ({ id: b.id, name: b.name, desc: b.desc, owned: owned.includes(b.id) })),
    owned,
    frames: support.framesState(req.user.support_frames),
  });
});
app.post('/api/support/checkout', authUser, async (req, res) => {
  if (!support.checkoutAvailable()) return res.status(503).json({ error: '收款尚未設定' });
  // A Checkout Session does not unlock anything. Only a verified webhook does.
  if (process.env.STRIPE_MOCK === '1') {
    return res.json({ url: 'https://checkout.stripe.com/c/pay/cs_test_mock', id: 'cs_test_mock' });
  }
  try {
    const Stripe = require('stripe');
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: support.API_VERSION });
    const params = support.buildCheckoutParams({ userId: req.user.id, origin: baseUrl(req), integrationId: support.integrationId() });
    const session = await stripe.checkout.sessions.create(params);
    res.json({ url: session.url, id: session.id });
  } catch (e) {
    console.error('support checkout failed');
    res.status(502).json({ error: '暫時未能開始付款' });
  }
});
app.put('/api/me', authUser, async (req, res) => {
  try {
    const f = {};
    if ('name' in req.body) f.name = cleanName(req.body.name);
    if ('avatar' in req.body && req.body.avatar !== 'photo') f.avatar = cleanAvatar(req.body.avatar);
    if ('bg' in req.body) f.bg = cleanBg(req.body.bg);
    if ('fx' in req.body) f.fx = cleanFx(req.body.fx);
    if ('pendant' in req.body) f.pendant = cleanPendant(req.body.pendant);
    if ('skins' in req.body && typeof req.body.skins === 'object') f.skins = req.body.skins;
    if (req.body.photo) {
      const raw = String(req.body.photo);
      const m = raw.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+=*)$/);
      if (!m) return res.status(400).json({ error: '相片格式無效' });
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 1_500_000) return res.status(400).json({ error: '相片太大' });
      const out = buf; // client already centre-crops and resizes to 256x256
      await db.setPhoto(req.user.id, out);
      f.avatar = 'photo';
    } else if (req.body.avatar === 'photo') {
      const existing = await db.getPhoto(req.user.id);
      if (existing && existing.length) f.avatar = 'photo';
    }
    const lockErr = await enforceUnlocks(req.user, f); if (lockErr) return res.status(403).json({ error: lockErr });
    const u = await db.updateUser(req.user.id, f);
    res.json({ user: db.pubUser(u) });
  } catch (e) { console.error(e); res.status(500).json({ error: '儲存失敗' }); }
});
app.get('/api/avatar/:id', async (req, res) => {
  const id = req.params.id;
  let u = await db.getUser(id) || await db.getUserByPubId(id);
  if (!u) {
    // try pubId match among recent rooms / not efficient; scan not available. History players use pub id.
    // fallback: look at seated rooms
    for (const room of rooms.values()) {
      const p = seated(room).find(x => x.id === id);
      if (p) { u = await db.getUser(p.pid); break; }
    }
  }
  if (!u) {
    // search all? skip
  }
  const uid = u ? u.id : id;
  const buf = await db.getPhoto(uid);
  if (!buf) return res.status(404).end();
  const type = buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : buf[0] === 0x89 ? 'image/png' : 'image/webp';
  res.type(type).set('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'public, max-age=300').send(buf);
});
app.get('/api/history', authUser, async (req, res) => {
  const list = await db.listHistory(req.user.id);
  res.json(list.map(g => {
    const { pids, ...rest } = g; const idx = (pids || []).indexOf(req.user.id);
    const me = rest.players && rest.players[idx];
    const players = (rest.players || []).map((pl, i) => ({ ...pl, photoUrl: pl.avatar === 'photo' ? `/api/avatar/${(pids||[])[i]}?v=${pl.pv || 0}` : `/img/av/${pl.avatar||'fox'}.webp` }));
    return { ...rest, players, myId: me && me.id, myRole: me && me.role };
  }));
});
// GM-only: history of ALL rooms' completed games. Server-side GM gate;
// the frontend flag alone never grants this. pids (internal user ids) are stripped.
app.get('/api/gm/history', authUser, async (req, res) => {
  if (!db.isGM(req.user)) return res.status(403).json({ error: '只有 GM 可以查看全部遊戲歷史' });
  const list = await db.listAllHistory(100);
  res.json(list.map(g => {
    const { pids, ...rest } = g;
    return rest;
  }));
});
app.get('/api/stats', authUser, async (req, res) => res.json(await db.getStats(req.user.id)));
app.get('/api/leaderboard', async (req, res) => {
  try {
    const viewer = await db.getUserByToken(bearer(req));
    const { players, me } = await db.leaderboardView(100, viewer);
    const body = { players, limit: 100 };
    if (viewer && me) body.me = me;
    res.set('Cache-Control', 'no-store').json(body);
  } catch (e) {
    console.error('leaderboard', e);
    res.status(500).json({ error: '暫時無法載入排行榜' });
  }
});
app.get('/api/game/:gid', async (req, res) => {
  const g = await db.getGame(req.params.gid); if (!g) return res.status(404).json({ error: 'not found' });
  const viewer = await db.getUserByToken(bearer(req)) || (req.query.pid && await db.getUserByGuestKey(String(req.query.pid))) || (req.query.pid && await db.getUser(String(req.query.pid)));
  const idx = viewer ? (g.pids || []).indexOf(viewer.id) : -1;
  const { pids, ...rest } = g;
  res.json({ ...rest, myId: idx >= 0 && rest.players[idx] ? rest.players[idx].id : null });
});
// ---------- Google sign-in (enabled when GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are set) ----------
const G_ID = process.env.GOOGLE_CLIENT_ID, G_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const oauthStates = new Map();
const baseUrl = (req) => process.env.PUBLIC_URL || `${req.headers['x-forwarded-proto'] || req.protocol}://${req.get('host')}`;
app.get('/api/config', (req, res) => { const pub = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || ''; res.json({ google: !!(G_ID && G_SECRET), apple: !!appleWebClientId(), appleClientId: appleWebClientId(), publicUrl: pub && !/localhost|127\.0\.0\.1/.test(pub) ? pub.replace(/\/$/, '') : 'https://avalon-roundtable-10t9.onrender.com' }); });
app.post('/api/auth/google/start', async (req, res) => {
  if (!G_ID || !G_SECRET) return res.status(503).json({ error: 'Google 登入尚未設定' });
  const u = await db.getUserByToken(bearer(req));
  const state = crypto.randomBytes(18).toString('hex');
  for (const [k, v] of oauthStates) if (v.exp < Date.now()) oauthStates.delete(k);
  oauthStates.set(state, { linkId: u ? u.id : null, room: String(req.body.room || '').slice(0, 8), exp: Date.now() + 10 * 60 * 1000 });
  const q = new URLSearchParams({ client_id: G_ID, redirect_uri: baseUrl(req) + '/auth/google/callback', response_type: 'code', scope: 'openid email profile', state, prompt: 'select_account' });
  res.json({ url: 'https://accounts.google.com/o/oauth2/v2/auth?' + q });
});
app.get('/auth/google/callback', async (req, res) => {
  const st = oauthStates.get(String(req.query.state || '')); oauthStates.delete(String(req.query.state || ''));
  if (!st || st.exp < Date.now() || !req.query.code) return res.redirect('/?gerr=state');
  try {
    const tok = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ code: String(req.query.code), client_id: G_ID, client_secret: G_SECRET, redirect_uri: baseUrl(req) + '/auth/google/callback', grant_type: 'authorization_code' }) }).then(r => r.json());
    if (!tok.access_token) throw new Error('token exchange failed');
    const info = await fetch('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: 'Bearer ' + tok.access_token } }).then(r => r.json());
    if (!info.sub) throw new Error('no sub');
    let u = await db.getUserByGoogle(info.sub);
    // Returning Google user: an account linked before the +2000 bonus
    // existed gets the one-time backfill now; a fresh link/create below
    // pays the bonus through grantRegistrationBonus instead.
    if (u) await db.backfillRegistrationBonus(u.id);
    if (!u && st.linkId) { const cur = await db.getUser(st.linkId); if (cur && !cur.google_sub) { u = await db.linkGoogle(cur.id, info.sub, info.email); await db.grantRegistrationBonus(u.id); } }
    if (!u) { u = await db.createGuest({ guestKey: 'g:' + info.sub, name: cleanName(info.given_name || info.name) }); u = await db.linkGoogle(u.id, info.sub, info.email); await db.grantRegistrationBonus(u.id); }
    const token = await db.createSession(u.id);
    res.redirect('/#gauth=' + token + (st.room ? '&room=' + encodeURIComponent(st.room) : ''));
  } catch (e) { console.error('google oauth', e.message); res.redirect('/?gerr=google'); }
});
// ---------- Sign in with Apple (enabled when APPLE_CLIENT_ID / APPLE_BUNDLE_ID are set) ----------
// App Store guideline 4.8: offering Google sign-in means Sign in with
// Apple must be offered too. The web button uses Apple's JS SDK with the
// Services ID (APPLE_CLIENT_ID); the future app shell will get an identity
// token from the native plugin (aud = bundle id, APPLE_BUNDLE_ID) and POST
// it to the same endpoint. Both env vars accept comma-separated values;
// the union is the audience allowlist. Until they are set the endpoint
// answers 503 and /api/config reports apple:false so no broken button
// shows. Apple accounts are separate rows keyed by the Apple `sub` —
// never auto-merged with Google/username accounts, and never GM (isGM
// only matches a verified Google email or GM_USER_ID).
function appleAudiences() {
  return [process.env.APPLE_CLIENT_ID, process.env.APPLE_BUNDLE_ID]
    .flatMap(v => String(v || '').split(',')).map(s => s.trim()).filter(Boolean);
}
function appleWebClientId() {
  const first = String(process.env.APPLE_CLIENT_ID || '').split(',')[0].trim();
  return first || null;
}
const APPLE_ISS = 'https://appleid.apple.com';
let appleKeys = { byKid: new Map(), fetchedAt: 0 };
function appleJwksUrl() {
  // Test seam only: a localhost override lets test/apple-auth.js serve a
  // mock JWKS. Any non-localhost value is ignored, so production always
  // verifies against Apple's real keys.
  const u = String(process.env.APPLE_JWKS_URL || '');
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(u) ? u : APPLE_ISS + '/auth/keys';
}
async function appleKeyFor(kid) {
  const fresh = Date.now() - appleKeys.fetchedAt < 3600 * 1000;
  if (fresh && appleKeys.byKid.has(kid)) return appleKeys.byKid.get(kid);
  if (fresh && Date.now() - appleKeys.fetchedAt < 60 * 1000) return null; // unknown kid: refetch at most once a minute
  const res = await fetch(appleJwksUrl());
  if (!res.ok) throw new Error('jwks fetch failed');
  const jwks = await res.json();
  const byKid = new Map();
  for (const jwk of (jwks && jwks.keys) || []) {
    if (!jwk || !jwk.kid || jwk.kty !== 'RSA') continue;
    try { byKid.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' })); } catch (e) { /* skip unusable key */ }
  }
  appleKeys = { byKid, fetchedAt: Date.now() };
  return byKid.get(kid) || null;
}
const b64urlJson = (s) => JSON.parse(Buffer.from(String(s), 'base64url').toString('utf8'));
// Verify an Apple identity token (RS256 JWT). Throws on any problem; the
// caller answers a generic 401 so no detail leaks.
async function verifyAppleToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new Error('bad token');
  const header = b64urlJson(parts[0]);
  if (!header || header.alg !== 'RS256' || !header.kid) throw new Error('bad header');
  const key = await appleKeyFor(String(header.kid));
  if (!key) throw new Error('unknown kid');
  const ok = crypto.verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), key, Buffer.from(parts[2], 'base64url'));
  if (!ok) throw new Error('bad signature');
  const claims = b64urlJson(parts[1]);
  if (!claims || claims.iss !== APPLE_ISS) throw new Error('bad iss');
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!auds.some(a => appleAudiences().includes(a))) throw new Error('bad aud');
  if (!claims.sub || !(Number(claims.exp) > Math.floor(Date.now() / 1000) - 60)) throw new Error('expired');
  return claims;
}
// Find-or-create the Apple account, mirroring the Google callback's
// economy rules: a returning user gets the one-time backfill check, a
// brand-new account starts at 2500 coins / 100 diamonds and receives the
// +2000 registration bonus exactly once.
async function appleSignIn(identityToken, name, emailHint) {
  const claims = await verifyAppleToken(identityToken);
  let u = await db.getUserByApple(claims.sub);
  if (u) { await db.backfillRegistrationBonus(u.id); return u; }
  const email = String(claims.email || emailHint || '').trim().slice(0, 120);
  u = await db.createGuest({ guestKey: 'a:' + claims.sub, name: cleanName(name) });
  u = await db.linkApple(u.id, claims.sub, email.includes('@') ? email : null);
  await db.grantRegistrationBonus(u.id);
  return u;
}
app.post('/api/auth/apple', async (req, res) => {
  if (!appleAudiences().length) return res.status(503).json({ error: 'Apple 登入尚未設定' });
  try {
    const body = req.body || {};
    const u = await appleSignIn(body.identityToken || body.id_token, body.name, body.email);
    const token = await db.createSession(u.id);
    const ready = await db.ensureSupportFrames(u);
    res.json({ token, user: db.pubUser(ready), stats: await db.getStats(ready.id) });
  } catch (e) { res.status(401).json({ error: 'Apple 登入失敗，請再試一次' }); }
});
// form_post fallback: when the JS SDK popup is unavailable (in-app
// browsers), Apple redirects here with the identity token. This is the
// return URL registered on the Services ID. Name/email arrive only on
// the first authorization, in the `user` JSON field.
app.post('/auth/apple/callback', express.urlencoded({ extended: false, limit: '64kb' }), async (req, res) => {
  if (!appleAudiences().length) return res.redirect('/?aerr=apple');
  try {
    let name = '', email = '';
    try { const extra = JSON.parse(String(req.body.user || '{}')); name = [extra.name && extra.name.firstName, extra.name && extra.name.lastName].filter(Boolean).join(' '); email = extra.email || ''; } catch (e) { /* first-auth extras are optional */ }
    const u = await appleSignIn(req.body.id_token, name, email);
    const token = await db.createSession(u.id);
    res.redirect('/#aauth=' + token);
  } catch (e) { console.error('apple oauth', e.message); res.redirect('/?aerr=apple'); }
});
// Domain verification file for the Apple Developer console: paste the
// downloaded file's contents into APPLE_DOMAIN_ASSOCIATION and this
// route serves it; unset means 404.
app.get('/.well-known/apple-developer-domain-association.txt', (req, res) => {
  const body = process.env.APPLE_DOMAIN_ASSOCIATION;
  if (!body) return res.status(404).type('text/plain').send('not found');
  res.type('text/plain').send(body);
});
app.get('/g/:gid', (req, res) => res.redirect('/?game=' + encodeURIComponent(req.params.gid)));
app.get(['/r/:code', '/room/:code'], (req, res) => res.redirect('/?room=' + encodeURIComponent(req.params.code.toUpperCase())));

async function userByKey(guestKey) {
  const key = String(guestKey || '').trim();
  if (key.length < 8 || key.length > 80) return null;
  // User id and public id win over guest_key so a later empty row cannot shadow the real account.
  return await db.getUser(key) || await db.getUserByPubId(key) || await db.getUserByGuestKey(key);
}
async function resolveIdentity(keys) {
  const seen = new Set();
  for (const raw of keys) {
    const key = String(raw || '').trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const u = await userByKey(key);
    if (u) return u;
  }
  return null;
}
async function bindSocketUser(socket, token, guestKey, profile, userId) {
  let u = token ? await db.getUserByToken(token) : null;
  if (!u) u = await resolveIdentity([userId, guestKey]);
  const key = String(guestKey || '').trim();
  if (!u && key.length >= 8 && key.length <= 80) u = await db.createGuest({ guestKey: key, name: cleanName(profile && profile.name), avatar: cleanAvatar(profile && profile.avatar), bg: cleanBg(profile && profile.bg), fx: cleanFx(profile && profile.fx), pendant: cleanPendant(profile && profile.pendant) });
  if (!u) return null;
  u = await db.ensureSupportFrames(u);
  socket.data.pid = u.id;
  vetoCache.set(u.id, db.isGM(u) ? 999 : (u.veto_cards == null ? 1 : u.veto_cards));
  socket.data.name = u.name || cleanName(profile && profile.name);
  socket.data.avatar = u.avatar; socket.data.pv = u.updated_at ? new Date(u.updated_at).getTime() : 0;
  socket.data.bg = u.bg;
  socket.data.fx = u.fx;
  socket.data.pendant = u.pendant || 'none';
  const owned = db.parseBenefits(u);
  socket.data.badge = owned.includes('badge');
  socket.data.spotlight = owned.includes('silver');
  socket.data.supportEmote = owned.includes('emote');
  const econ = companions.normalize(u.economy);
  socket.data.pet = companions.publicPetFromState(econ);
  socket.data.speechFrame = !!econ.speechFrame;
  socket.data.frame = econ.frame || '';
  return u;
}
async function refreshCompanion(pid) {
  if (!pid) return;
  const econ = await db.getEconomy(pid);
  const pet = companions.publicPetFromState(econ);
  const speechFrame = !!econ.speechFrame;
  const frame = econ.frame || '';
  for (const s of io.sockets.sockets.values()) if (s.data.pid === pid) {
    s.data.pet = pet; s.data.speechFrame = speechFrame; s.data.frame = frame;
  }
  for (const room of rooms.values()) {
    let changed = false;
    const paint = (p) => {
      if (!p || p.pid !== pid) return;
      p.pet = pet; p.speechFrame = speechFrame; p.frame = frame; changed = true;
    };
    for (const p of room.seats || []) paint(p);
    if (room.game) for (const p of room.game.seats || []) paint(p);
    if (changed) broadcast(room);
  }
}
function paintSupport(userId, owned) {
  const list = Array.isArray(owned) ? owned : [];
  const badge = list.includes('badge');
  const spotlight = list.includes('silver');
  const supportEmote = list.includes('emote');
  for (const s of io.sockets.sockets.values()) {
    if (s.data.pid !== userId) continue;
    s.data.badge = badge;
    s.data.spotlight = spotlight;
    s.data.supportEmote = supportEmote;
  }
  for (const room of rooms.values()) {
    let changed = false;
    for (const p of room.seats) if (p && p.pid === userId) { p.badge = badge; p.spotlight = spotlight; changed = true; }
    if (room.game) for (const p of room.game.seats) if (p && p.pid === userId) { p.badge = badge; p.spotlight = spotlight; changed = true; }
    if (changed) broadcast(room);
  }
}

const voicePub = new Map();
const discovery = new Map();
const floors = new Map();
const presenceGone = new Map();
const PRESENCE_GRACE_MS = Number(process.env.PRESENCE_GRACE_MS) > 0 ? Number(process.env.PRESENCE_GRACE_MS) : 4000;
// Stage 2 (online reconnect): a disconnected player's seat is kept for 45s;
// after that the player is treated as having left (lobby: stand up + leave;
// mid-game: the seat becomes claimable, like abandonSeat, so someone else
// can take over the role and the game never stalls on a gone player).
// Face-to-face keeps the old behaviour: seats are never released on a
// socket drop (the player is physically in the room).
const RECONNECT_MS = Number(process.env.RECONNECT_MS) > 0 ? Number(process.env.RECONNECT_MS) : 45000;
// Reconnect-release timers live in this module-level map, NOT on the room:
// roomSnapshot() JSON-serialises the room and a Timeout is circular (same
// reason as phaseTimers).
const reconnectTimers = new Map();
function clearReconnectTimer(room, pid) {
  if (!room || !pid) return;
  const t = reconnectTimers.get(room.code + ':' + pid);
  if (t) { clearTimeout(t); reconnectTimers.delete(room.code + ':' + pid); }
}
// True while a seated player is past the short blip grace but still inside
// the 45s reconnect window: the seat shows 「重連中」.
function playerReconnecting(room, pid) {
  if (!room || !pid || socketsInRoom(room, pid) > 0) return false;
  if (!room.members.has(pid) && !isSeatedPid(room, pid)) return false;
  const at = presenceGone.get(room.code) && presenceGone.get(room.code).get(pid);
  return !!(at && Date.now() - at >= PRESENCE_GRACE_MS && Date.now() - at < RECONNECT_MS);
}
const SPEAK_TURN_MS = Number(process.env.SPEAK_MS) > 0 ? Number(process.env.SPEAK_MS) : SPEAK_MS;
// Stage 4 (online speaking modes): host-adjustable durations, live-changeable
// through the settings action. Defaults follow the spec: turn 60s, hand 45s,
// open 60s (0 = unlimited). An explicit SPEAK_MS / HAND_MS env (used by
// tests for fast turns) wins over the room setting.
const SPEAK_SECS = [30, 45, 60, 90, 120];
const HAND_SECS = [30, 45, 60, 90];
const OPEN_SECS = [0, 30, 45, 60, 90, 120];
const HAND_MS_ENV = Number(process.env.HAND_MS) > 0 ? Number(process.env.HAND_MS) : 0;
function speakMs(room) {
  if (Number(process.env.SPEAK_MS) > 0) return SPEAK_TURN_MS;
  const s = room && room.settings && room.settings.speakSecs;
  return SPEAK_SECS.includes(s) ? s * 1000 : 60000;
}
function handMs(room) {
  if (HAND_MS_ENV) return HAND_MS_ENV;
  const s = room && room.settings && room.settings.handSecs;
  return HAND_SECS.includes(s) ? s * 1000 : 45000;
}
function openMs(room) {
  const s = room && room.settings && room.settings.openSecs;
  if (s === 0) return 0;
  if (OPEN_SECS.includes(s)) return s * 1000;
  return TEAM_DISCUSS_MS;
}
// Whole-discussion clock for the team phase, by speaking mode. Turn mode
// keeps the full round open long enough for every speaker (at least the old
// 60s backstop); an explicit TEAM_DISCUSS_MS env still wins, so the older
// tests that force selection with a 400ms clock keep working. Hand mode
// keeps the old backstop. Open mode uses the host's round length, or no
// clock at all when unlimited.
const TEAM_DISCUSS_ENV = Number(process.env.TEAM_DISCUSS_MS) > 0;
function teamDiscussMs(room) {
  const mode = voiceMode(room);
  if (mode === 'open') return openMs(room);
  if (TEAM_DISCUSS_ENV) return TEAM_DISCUSS_MS;
  if (mode === 'turn') {
    const g = room && room.game;
    const n = g && Array.isArray(g.seats) ? g.seats.length : 5;
    return Math.max(60000, n * speakMs(room));
  }
  return TEAM_DISCUSS_MS;
}
// Hand-mode grant timers live in this module-level map, NOT on the room:
// roomSnapshot() JSON-serialises the room and a Timeout is circular (same
// reason as phaseTimers and reconnectTimers).
const grantTimers = new Map();
function clearGrantTimer(room) {
  if (!room) return;
  const t = grantTimers.get(room.code);
  if (t) { clearTimeout(t); grantTimers.delete(room.code); }
}
// Revoke the current grant (timeout, host skip, disconnect, mode change):
// the holder's published mic is dropped so nobody keeps talking.
function revokeGrant(room) {
  if (!room) return;
  clearGrantTimer(room);
  const id = room.voiceGrant;
  room.voiceGrant = null;
  room.voiceGrantDeadline = 0;
  if (!id) return;
  const m = voicePub.get(room.code);
  if (!m) return;
  for (const pid of [...m.keys()]) if (pubId(pid) === id) voiceDrop(room, pid);
}
function armGrantTimer(room) {
  const ms = handMs(room);
  room.voiceGrantMs = ms;
  rearmGrantTimer(room, Date.now() + ms);
}
function rearmGrantTimer(room, deadline) {
  clearGrantTimer(room);
  room.voiceGrantDeadline = deadline;
  grantTimers.set(room.code, setTimeout(() => {
    grantTimers.delete(room.code);
    if (!rooms.has(room.code)) return;
    revokeGrant(room);
    broadcast(room);
  }, Math.max(0, deadline - Date.now())));
}
function grantView(room) {
  const id = room && room.voiceGrant;
  if (!id) return null;
  const dl = room.voiceGrantDeadline || 0;
  return { id, ms: room.voiceGrantMs || handMs(room), deadline: dl, remainingMs: Math.max(0, dl - Date.now()) };
}
function raiseKey(room) {
  const g = room && room.game;
  return g ? g.gid + ':' + (g.discuss || 0) : 'lobby';
}
function currentRaiseCounts(room) {
  const rc = room && room.raiseCounts;
  if (!rc || rc.key !== raiseKey(room)) return {};
  return { ...(rc.counts || {}) };
}
let floorSerial = 1;
const DISCOVER_RADIUS_KM = 15;
const DISCOVER_TTL_MS = Number(process.env.DISCOVER_TTL_MS) > 0 ? Number(process.env.DISCOVER_TTL_MS) : 15 * 60 * 1000;
const DISCOVER_MAX = 12;
function voiceBucket(code) { let m = voicePub.get(code); if (!m) { m = new Map(); voicePub.set(code, m); } return m; }
function silenceRoom(room) {
  if (!room) return;
  room.says = [];
  clearFloor(room);
  clearGrantTimer(room);
  room.voiceGrant = null;
  room.voiceGrantDeadline = 0;
  const m = voicePub.get(room.code);
  voicePub.delete(room.code);
  if (m) for (const pid of m.keys()) { const id = pubId(pid); io.to(room.code).emit('voice:state', { id, on: false }); io.to(room.code).emit('voice:gone', { id }); }
  io.to(room.code).emit('voice:mode', { on: false });
}
function micMode(room) { return !!(room && room.settings && room.settings.mic === true); }
function voiceMode(room) {
  const v = room && room.settings && room.settings.voice;
  return v === 'open' || v === 'hand' || v === 'turn' ? v : 'turn';
}
const SAY_MAX = 40;
const SAY_KEEP = 12;
function cleanSay(raw) {
  if (typeof raw !== 'string') return { error: '請輸入文字' };
  const chars = Array.from(raw.slice(0, 200).replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim());
  if (!chars.length) return { error: '請輸入文字' };
  if (chars.length > SAY_MAX) return { error: '最多 40 個字' };
  return { text: chars.join('') };
}
function sayFrom(room, pid) {
  const lobby = findPlayer(room, pid);
  if (lobby) return { id: lobby.id, name: String(lobby.name || '騎士').slice(0, 24), seat: findSeat(room, pid) + 1 };
  const seats = room.game && room.game.seats;
  if (!Array.isArray(seats)) return null;
  const i = seats.findIndex(s => s && s.pid === pid);
  if (i < 0) return null;
  return { id: seats[i].id, name: String(seats[i].name || '騎士').slice(0, 24), seat: i + 1 };
}
function publicSays(room) {
  if (!micMode(room) || !Array.isArray(room.says)) return [];
  const out = [];
  for (const l of room.says) {
    if (!l || typeof l !== 'object') continue;
    const text = typeof l.text === 'string' ? Array.from(l.text).slice(0, SAY_MAX).join('') : '';
    const id = String(l.id || '');
    if (!text || !id) continue;
    out.push({
      id,
      name: String(l.name || '騎士').slice(0, 24),
      seat: Math.max(0, Math.min(12, l.seat | 0)),
      text,
      t: l.t | 0,
    });
  }
  return out.slice(-SAY_KEEP);
}
function voiceDrop(room, pid, sid) {
  if (!room || !pid) return;
  const m = voicePub.get(room.code); if (!m) return;
  const cur = m.get(pid); if (!cur || (sid && cur.sid !== sid)) return;
  m.delete(pid); if (!m.size) voicePub.delete(room.code);
  const id = pubId(pid);
  io.to(room.code).emit('voice:state', { id, on: false });
  io.to(room.code).emit('voice:gone', { id });
}
function socketsInRoom(room, pid) {
  let n = 0;
  for (const s of io.sockets.sockets.values()) if (s.data.room === room.code && s.data.pid === pid) n++;
  return n;
}
function markOnline(room, pid) {
  const m = presenceGone.get(room.code);
  if (m) m.delete(pid);
  clearReconnectTimer(room, pid);
}
function playerOnline(room, pid) {
  if (!room || !pid) return false;
  if (socketsInRoom(room, pid) > 0) return true;
  const at = presenceGone.get(room.code) && presenceGone.get(room.code).get(pid);
  return !!(at && Date.now() - at < PRESENCE_GRACE_MS);
}
function markMaybeOffline(room, pid) {
  if (!room || !pid || socketsInRoom(room, pid) > 0) return;
  let m = presenceGone.get(room.code);
  if (!m) { m = new Map(); presenceGone.set(room.code, m); }
  if (!m.has(pid)) m.set(pid, Date.now());
  const at = m.get(pid);
  setTimeout(async () => {
    if (!rooms.has(room.code)) return;
    const cur = presenceGone.get(room.code);
    if (!cur || cur.get(pid) !== at || socketsInRoom(room, pid) > 0) return;
    const f = floors.get(room.code);
    const speaking = f && !f.paused && f.order[f.index] && f.order[f.index].pid === pid;
    if (speaking) advanceFloor(room, f.token);
    // Stage 4: a disconnected grant holder loses the mic at once (same
    // grace as the speaking skip above); the host can grant someone else.
    if (room.voiceGrant && room.voiceGrant === pubId(pid)) revokeGrant(room);
    // Stage 2: a confirmed-gone player in an online game defaults their
    // pending vote / quest card at once, so the phase settles as soon as
    // the remaining online players have acted instead of waiting out the
    // full clock. Face-to-face has no phase clock and no auto-defaults.
    const g = room.game;
    if (micMode(room) && g && g.phase !== 'end') {
      const gs = g.seats.find(s => s && s.pid === pid);
      if (gs) {
        try {
          if (g.phase === 'vote' && !(gs.id in g.votes)) await castVote(room, gs, false);
          else if (g.phase === 'quest' && g.team.includes(gs.id) && !(gs.id in g.questVotes)) await castQuest(room, gs, 'success');
        } catch (e) { console.error('offlineDefault', e); }
      }
    }
    if (rooms.has(room.code)) { armPhaseTimer(room); syncFloor(room); }
    broadcast(room);
  }, PRESENCE_GRACE_MS);
  // Stage 2: arm the 45s seat-release timer (online mode only).
  armReconnectRelease(room, pid);
}
// Arm (once per disconnect) the timer that treats a still-gone online-mode
// player as having left after RECONNECT_MS: lobby seats are stood up and
// the player leaves; a mid-game seat becomes claimable like abandonSeat.
// Reconnecting clears the timer via markOnline.
function armReconnectRelease(room, pid) {
  if (!room || !pid || !micMode(room)) return;
  const key = room.code + ':' + pid;
  if (reconnectTimers.has(key)) return;
  const at = presenceGone.get(room.code) && presenceGone.get(room.code).get(pid);
  reconnectTimers.set(key, setTimeout(() => {
    reconnectTimers.delete(key);
    if (!rooms.has(room.code)) return;
    if (socketsInRoom(room, pid) > 0) return;
    const cur = presenceGone.get(room.code);
    if (!cur || cur.get(pid) !== at) return;
    if (!room.members.has(pid) && !isSeatedPid(room, pid)) return;
    const g = room.game;
    if (g && g.phase !== 'end') abandonSeat(room, pid);
    else {
      const wasHost = room.hostPid === pid;
      standUp(room, pid);
      room.members.delete(pid);
      if (room.watchers) delete room.watchers[pid];
      pidRoom.delete(pid);
      if (wasHost) pickNextHost(room, pid);
      if (!room.members.size && !seated(room).length) { dropRoom(room.code); return; }
    }
    broadcast(room);
  }, RECONNECT_MS));
}
function floorView(room) {
  const f = floors.get(room.code);
  if (!f) return null;
  const base = { id: f.id, token: f.token, discuss: f.discuss, index: f.index, order: f.order.map(x => x.id), seats: f.order.map(x => x.seat), ms: f.ms, status: f.status, selectId: f.selectId || null, skipped: !!f.skipped };
  if (f.status === 'select') return { ...base, speaker: null, seat: null, deadline: 0, paused: false, remainingMs: 0 };
  if (!f.speaker) return null;
  const paused = !!f.paused;
  return { ...base, speaker: f.speaker, seat: f.seat, paused, remainingMs: paused ? Math.max(0, Math.round(f.remainingMs || 0)) : Math.max(0, (f.deadline || 0) - Date.now()), deadline: paused ? 0 : f.deadline };
}
function muteExcept(room, speakerPid) {
  const m = voicePub.get(room.code);
  if (!m) return;
  for (const pid of [...m.keys()]) if (pid !== speakerPid) voiceDrop(room, pid);
}
function clearFloor(room) {
  const f = room && floors.get(room.code);
  if (!f) return;
  clearTimeout(f.timer);
  floors.delete(room.code);
  if (f.speakerPid) voiceDrop(room, f.speakerPid);
}
function finishSpeaking(room) {
  const f = floors.get(room.code);
  if (!f || f.status === 'select') return false;
  clearTimeout(f.timer);
  f.timer = null;
  const prev = f.speakerPid;
  f.status = 'select';
  f.selectId = f.id + ':' + f.key;
  f.speaker = null;
  f.speakerPid = null;
  f.seat = null;
  f.deadline = 0;
  f.token += 1;
  if (prev) voiceDrop(room, prev);
  muteExcept(room, null);
  return true;
}
function scheduleFloorTimeout(room) {
  const f = floors.get(room.code);
  if (!f || f.status === 'select' || f.paused || !f.speaker) return;
  clearTimeout(f.timer);
  const wait = Math.max(0, (f.deadline || 0) - Date.now());
  if (!wait) return;
  const token = f.token;
  f.timer = setTimeout(() => {
    if (!rooms.has(room.code)) return;
    const cur = floors.get(room.code);
    if (!cur || cur.paused || cur.token !== token) return;
    if (advanceFloor(room, token)) broadcast(room);
  }, wait);
}
// Stage 4 host control: ＋15 秒 on the current speaker's turn. The token is
// unchanged, so the speaker's own 結束發言 button keeps working.
function addFloorTime(room, extraMs) {
  const f = floors.get(room.code);
  if (!f || f.status === 'select' || !f.speaker) return '現在沒有發言輪次';
  clearTimeout(f.timer);
  f.timer = null;
  if (f.paused) f.remainingMs = Math.max(0, f.remainingMs || 0) + extraMs;
  else {
    f.deadline = Date.now() + Math.max(0, (f.deadline || 0) - Date.now()) + extraMs;
    f.remainingMs = f.deadline - Date.now();
    scheduleFloorTimeout(room);
  }
  return null;
}
// Stage 4 host control: ＋15 秒 on the current phase clock (open mode).
// Mirrors armPhaseTimer's timer body so the same phaseTimeout runs.
function extendPhaseTimer(room, extraMs) {
  const g = room && room.game;
  if (!g || !g.phaseEndsAt) return '依家冇計時';
  const left = Math.max(0, g.phaseEndsAt - Date.now()) + extraMs;
  clearPhaseTimer(room);
  g.phaseEndsAt = Date.now() + left;
  const token = g._timedKey;
  phaseTimers.set(room.code, setTimeout(() => {
    phaseTimers.delete(room.code);
    if (!rooms.has(room.code) || !room.game || room.game._timedKey !== token) return;
    phaseTimeout(room).catch(e => console.error('phaseTimeout', e));
  }, left));
  return null;
}
function armFloor(room) {
  const f = floors.get(room.code);
  if (!f || f.status === 'select') return;
  clearTimeout(f.timer);
  const prevPid = f.speakerPid;
  while (f.index < f.order.length && !playerOnline(room, f.order[f.index].pid)) f.index++;
  if (f.index >= f.order.length) {
    finishSpeaking(room);
    return;
  }
  const cur = f.order[f.index];
  f.speaker = cur.id;
  f.speakerPid = cur.pid;
  f.seat = cur.seat;
  f.paused = false;
  // Stage 4: each speaker takes the host's current per-speaker setting, so
  // a mid-discussion change applies to the next speaker, not the last one.
  const ms = speakMs(room);
  f.ms = ms;
  f.remainingMs = ms;
  f.deadline = Date.now() + ms;
  f.token += 1;
  scheduleFloorTimeout(room);
  if (prevPid && prevPid !== cur.pid) voiceDrop(room, prevPid);
  muteExcept(room, cur.pid);
}
function pauseFloor(room) {
  const f = floors.get(room.code);
  if (!f || f.status !== 'speak' || !f.speaker) return '現在沒有發言輪次';
  if (f.paused) return null;
  clearTimeout(f.timer);
  f.timer = null;
  const left = f.deadline - Date.now();
  if (left <= 0) { advanceFloor(room, f.token); return null; }
  f.paused = true;
  f.remainingMs = left;
  f.deadline = 0;
  return null;
}
function resumeFloor(room) {
  const f = floors.get(room.code);
  if (!f || f.status !== 'speak' || !f.speaker) return '現在沒有發言輪次';
  if (!f.paused) return null;
  if (!(f.remainingMs > 0)) { f.paused = false; advanceFloor(room, f.token); return null; }
  f.paused = false;
  const wait = f.remainingMs;
  f.deadline = Date.now() + wait;
  scheduleFloorTimeout(room);
  return null;
}
function advanceFloor(room, token) {
  const f = floors.get(room.code);
  if (!f || f.status === 'select' || f.token !== token) return false;
  clearTimeout(f.timer);
  f.index += 1;
  armFloor(room);
  return true;
}
function speechSkipped(g) { return !!(g && g.phase === 'team' && g.rejects >= 2); }
function beginDirectSelect(room) {
  clearFloor(room);
  muteExcept(room, null);
  const g = room.game;
  const key = g.gid + ':' + (g.discuss || 0);
  const id = floorSerial++;
  floors.set(room.code, { id, token: 1, discuss: g.discuss || 0, key, status: 'select', selectId: id + ':' + key, skipped: true, order: [], index: 0, ms: SPEAK_TURN_MS, timer: null, speaker: null, speakerPid: null, seat: null, deadline: 0 });
}
function beginFloor(room) {
  const g = room.game;
  if (!g || g.phase !== 'team' || !micMode(room)) return;
  if (speechSkipped(g)) { beginDirectSelect(room); return; }
  clearFloor(room);
  const idxs = speakOrder(g.n, g.leader, g.seats.map(s => !!s));
  const order = idxs.map(i => ({ id: g.seats[i].id, pid: g.seats[i].pid, seat: i + 1 }));
  if (!order.length) return;
  const ms = speakMs(room);
  floors.set(room.code, { id: floorSerial++, token: 0, discuss: g.discuss || 0, key: g.gid + ':' + (g.discuss || 0), status: 'speak', selectId: null, skipped: false, paused: false, remainingMs: ms, order, index: 0, ms, timer: null, speaker: null, speakerPid: null, seat: null, deadline: 0 });
  armFloor(room);
}
function syncFloor(room) {
  if (!room) return;
  const g = room.game;
  // A grant only lives while the game is in a hand-mode team discussion.
  if (!micMode(room) || !g || g.phase !== 'team' || voiceMode(room) !== 'hand') revokeGrant(room);
  if (!micMode(room) || !g || g.phase !== 'team' || voiceMode(room) !== 'turn') { clearFloor(room); return; }
  const key = g.gid + ':' + (g.discuss || 0);
  const cur = floors.get(room.code);
  if (cur && cur.key === key) return;
  beginFloor(room);
}
function floorActive(room) {
  const f = room && floors.get(room.code);
  return f && f.speaker ? f : null;
}
function hostInRoom(room) { for (const s of io.sockets.sockets.values()) if (s.data.room === room.code && s.data.pid === room.hostPid) return true; return false; }
function coarseCoord(lat, lng) {
  const la = typeof lat === 'string' && lat.trim() ? Number(lat) : lat;
  const ln = typeof lng === 'string' && lng.trim() ? Number(lng) : lng;
  if (typeof la !== 'number' || typeof ln !== 'number' || !Number.isFinite(la) || !Number.isFinite(ln)) return null;
  if (la < -90 || la > 90 || ln < -180 || ln > 180) return null;
  return { lat: Math.round(la * 1000) / 1000, lng: Math.round(ln * 1000) / 1000 };
}
function publishDiscover(room, pid, coord) {
  const pin = { lat: coord.lat, lng: coord.lng, at: Date.now(), hostPid: pid };
  room.discover = pin;
  discovery.set(room.code, pin);
}
function clearDiscover(room) {
  if (!room) return;
  discovery.delete(room.code);
  if (room.discover) delete room.discover;
}
function adoptDiscover(room) {
  const d = room && room.discover;
  if (!d || typeof d !== 'object') return;
  const c = coarseCoord(d.lat, d.lng);
  const hostPid = typeof d.hostPid === 'string' && d.hostPid ? d.hostPid : room.hostPid;
  if (!c || !hostPid) { delete room.discover; return; }
  // A process restart is not an opt-out. Start a fresh TTL from boot; the
  // coarse point stays server-side and is never copied into a player view.
  const pin = { lat: c.lat, lng: c.lng, at: Date.now(), hostPid };
  room.discover = pin;
  discovery.set(room.code, pin);
}
function haversineKm(a, b) {
  const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
  const s1 = Math.sin(dLat / 2) ** 2, s2 = Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s1 + s2)));
}
function distanceLabel(km) { if (km <= 0.5) return '約 500 公尺內'; if (km <= 1) return '約 1 公里內'; if (km <= 2) return '約 2 公里內'; if (km <= 5) return '約 5 公里內'; if (km <= 10) return '約 10 公里內'; return '約 15 公里內'; }
function hostPublic(room) {
  const p = findPlayer(room, room.hostPid);
  let sock = null;
  if (!p) { for (const s of io.sockets.sockets.values()) if (s.data.pid === room.hostPid) { sock = s; break; } }
  const hostName = (p && p.name) || (sock && sock.data.name) || '房主';
  const hostAvatar = cleanAvatar((p && p.avatar) || (sock && sock.data.avatar) || 'fox');
  const hostBg = cleanBg((p && p.bg) || (sock && sock.data.bg));
  const id = (p && p.id) || (sock ? pubId(sock.data.pid) : '');
  const pv = Number((p && p.pv) || (sock && sock.data.pv) || 0) || 0;
  const hostPhoto = hostAvatar === 'photo' && /^[a-f0-9]{10}$/.test(id)
    ? `/api/avatar/${id}?v=${pv}`
    : `/img/av/${hostAvatar}.webp`;
  return { hostName, hostAvatar, hostBg, hostPhoto };
}
function touchDiscovery(room) {
  if (!room) return;
  const pin = discovery.get(room.code);
  if (!pin) return;
  // The public recap stays unlisted. A connected host keeps the opt-in warm
  // through the sweep below; lobby activity keeps a waiting room listed too.
  if (room.game && room.game.phase === 'end') return;
  pin.at = Date.now();
}
function expireDiscover(room, pin, now) {
  if (hostInRoom(room)) { pin.at = now; return false; }
  if (now - pin.at <= DISCOVER_TTL_MS) return false;
  clearDiscover(room);
  if (rooms.has(room.code)) broadcast(room);
  return true;
}
function searchNearby(origin) {
  const now = Date.now(), out = [];
  for (const [code, pin] of [...discovery]) {
    const room = rooms.get(code);
    if (!room || !pin || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lng)) {
      discovery.delete(code);
      if (room && room.discover) delete room.discover;
      continue;
    }
    // A dropped host socket is not an opt-out. Mobile networks reconnect
    // constantly; deleting here made an enabled room vanish from search
    // while the host's toggle still said it was open.
    if (expireDiscover(room, pin, now)) continue;
    if (room.game && room.game.phase === 'end') continue;
    if (pin.hostPid !== room.hostPid) pin.hostPid = room.hostPid;
    const km = haversineKm(origin, pin);
    if (km > DISCOVER_RADIUS_KM) continue;
    const seatedN = seated(room).length;
    const playing = !!(room.game && room.game.phase !== 'end');
    out.push({ code: room.code, name: '房間 ' + room.code, ...hostPublic(room), seated: seatedN, capacity: room.capacity, playing, distance: distanceLabel(km), _km: km });
  }
  out.sort((a, b) => a._km - b._km || (a.code < b.code ? -1 : 1));
  return out.slice(0, DISCOVER_MAX).map(({ _km, ...pub }) => pub);
}
function roomSocketIds(room, exceptPid) {
  const ids = [], seen = new Set();
  for (const s of io.sockets.sockets.values()) {
    if (s.data.room !== room.code || !s.data.pid || s.data.pid === exceptPid || seen.has(s.data.pid)) continue;
    seen.add(s.data.pid); ids.push(pubId(s.data.pid));
  }
  return ids;
}
function voiceRoster(room) {
  const m = voicePub.get(room.code), rows = [];
  if (m) for (const [pid, v] of m) if (v && v.on) rows.push({ id: pubId(pid), on: true });
  return rows;
}
function iceConfig() {
  const servers = [];
  const stun = process.env.STUN_URL == null ? 'stun:stun.l.google.com:19302' : String(process.env.STUN_URL);
  if (stun && stun !== '0' && stun !== 'off') servers.push({ urls: stun.split(',').map(s => s.trim()).filter(Boolean) });
  const turn = !!(process.env.TURN_URL && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL);
  if (turn) servers.push({ urls: String(process.env.TURN_URL).split(',').map(s => s.trim()).filter(Boolean), username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
  return { iceServers: servers, turn };
}
function allowBurst(socket, key, limit, windowMs) {
  const now = Date.now();
  const bag = socket.data.rl || (socket.data.rl = {});
  const b = bag[key] || (bag[key] = { t: now, n: 0 });
  if (now - b.t > windowMs) { b.t = now; b.n = 0; }
  b.n += 1; return b.n <= limit;
}
function voiceCtx(socket) {
  const pid = socket.data.pid, room = socket.data.room && rooms.get(socket.data.room);
  if (!pid || !room || !room.members.has(pid)) return null;
  return { pid, room };
}

io.on('connection', (socket) => {
  socket.on('hello', async ({ token, guestKey, pid: rawPid, userId, name, avatar, bg, fx, pendant } = {}, cb = () => {}) => {
    socket.data.sent = null; socket.data.lastJ = null;
    const u = await bindSocketUser(socket, token, guestKey || rawPid, { name, avatar, bg, fx, pendant }, userId || rawPid);
    if (!u) return cb({ error: '請先登入或建立訪客' });
    const pid = u.id;
    const code = pidRoom.get(pid); const room = code && rooms.get(code);
    if (room && (room.members.has(pid) || isSeatedPid(room, pid))) {
      const lobby = findPlayer(room, pid);
      ensureLobbySeat(room, pid);
      room.members.add(pid); pidRoom.set(pid, code);
      if (lobby && (!room.game || room.game.phase === 'end')) applyProfile(lobby, socket.data);
      if (isSeatedPid(room, pid)) { if (room.watchers) delete room.watchers[pid]; }
      else rememberWatcher(room, socket);
      socket.join(code); socket.data.room = code; markOnline(room, pid);
      if (room.hostPid === pid) { const pin = discovery.get(code); if (pin) pin.at = Date.now(); }
      broadcast(room);
      const seatedNow = isSeatedPid(room, pid);
      return cb({ room: code, user: db.pubUser(u), spectating: !seatedNow, seated: seatedNow });
    }
    cb({ room: null, user: db.pubUser(u), spectating: false, seated: false });
  });
  socket.on('profile', async (prof = {}) => {
    const pid = socket.data.pid; if (!pid) return;
    // prefer server copy; optional live tweaks while socket is connected
    const u = await db.getUser(pid);
    if (u) {
      socket.data.name = u.name; socket.data.avatar = u.avatar; socket.data.pv = u.updated_at ? new Date(u.updated_at).getTime() : 0; socket.data.bg = u.bg; socket.data.fx = u.fx; socket.data.pendant = u.pendant;
    }
    const room = socket.data.room && rooms.get(socket.data.room);
    if (room && (!room.game || room.game.phase === 'end')) { const p = findPlayer(room, pid); if (p) { applyProfile(p, socket.data); broadcast(room); } else { rememberWatcher(room, socket); broadcast(room); } }
  });
  socket.on('create', async (data, cb = () => {}) => {
    socket.data.sent = null; socket.data.lastJ = null;
    const pid = socket.data.pid; if (!pid) return cb({ error: '請先設定暱稱' });
    const cur = pidRoom.get(pid) && rooms.get(pidRoom.get(pid));
    if (cur && cur.game && cur.game.phase !== 'end' && isSeatedPid(cur, pid))
      return cb({ error: '你正在另一局遊戲中', room: cur.code, stillSeated: true });
    leaveCurrent(socket, pid, true);
    const room = makeRoom(socket.data);
    // 網殺 creates the room with the mic on; 面殺 (and any older client
    // sending no payload) keeps the default mic off.
    room.settings.mic = !!(data && data.mic);
    pidRoom.set(pid, room.code); socket.join(room.code); socket.data.room = room.code; markOnline(room, pid);
    broadcast(room); cb({ room: room.code });
  });
  socket.on('join', ({ code, pin } = {}, cb = () => {}) => {
    socket.data.sent = null; socket.data.lastJ = null;
    const pid = socket.data.pid; if (!pid) return cb({ error: '請先設定暱稱' });
    code = String(code || '').toUpperCase().trim();
    const room = rooms.get(code); if (!room) return cb({ error: `找不到房間 ${code}` });
    const returning = room.members.has(pid) || isSeatedPid(room, pid);
    if (room.pin && !returning && String(pin || '') !== room.pin) return cb({ error: '房間密碼不正確', locked: true });
    const cur = pidRoom.get(pid) && rooms.get(pidRoom.get(pid));
    if (cur && cur !== room && cur.game && cur.game.phase !== 'end' && isSeatedPid(cur, pid))
      return cb({ error: '你正在另一局遊戲中', room: cur.code, stillSeated: true });
    if (cur !== room) leaveCurrent(socket, pid, true);
    ensureLobbySeat(room, pid);
    room.members.add(pid); pidRoom.set(pid, code);
    if (isSeatedPid(room, pid)) { if (room.watchers) delete room.watchers[pid]; }
    else rememberWatcher(room, socket);
    socket.join(code); socket.data.room = code; markOnline(room, pid); broadcast(room);
    cb({ room: code, spectating: !isSeatedPid(room, pid), seated: isSeatedPid(room, pid) });
  });
  socket.on('leave', (payload, cb = () => {}) => {
    if (typeof payload === 'function') { cb = payload; payload = {}; }
    if (!payload || typeof payload !== 'object') payload = {};
    if (typeof cb !== 'function') cb = () => {};
    socket.data.sent = null; socket.data.lastJ = null;
    const pid = socket.data.pid; const room = pid && pidRoom.get(pid) && rooms.get(pidRoom.get(pid));
    if (!room) { socket.data.room = null; return cb({ ok: true }); }
    const live = room.game && room.game.phase !== 'end';
    const seatedNow = isSeatedPid(room, pid);
    if (payload.abandon && seatedNow) {
      const code = room.code;
      abandonSeat(room, pid);
      socket.leave(code);
      if (socket.data.room === code) socket.data.room = null;
      if (rooms.has(code)) broadcast(rooms.get(code) || room);
      return cb({ ok: true, abandoned: true });
    }
    if (live && seatedNow) {
      socket.leave(room.code);
      if (socket.data.room === room.code) socket.data.room = null;
      broadcast(room);
      return cb({ ok: true, stillSeated: true, room: room.code });
    }
    if (room.watchers) delete room.watchers[pid];
    leaveCurrent(socket, pid, true);
    cb({ ok: true });
  });
  socket.on('act', async ({ type, data } = {}, cb = () => {}) => {
    const pid = socket.data.pid; const room = socket.data.room && rooms.get(socket.data.room);
    if (!room || !room.members.has(pid) && !findPlayer(room, pid) && room.hostPid !== pid) return cb({ error: '你不在房間中' });
    room.members.add(pid);
    const GAME_ACTS = { vote:1, propose:1, quest:1, lady:1, assassinate:1, identify:1, skipidentify:1, sword:1, swordflip:1, swordskip:1, veto:1, earlyassassin:1, ready:1, pastorack:1, veil:1 };
    if (GAME_ACTS[String(type)] && room.game && room.game.phase !== 'end' && !inGameSeat(room, pid) && !(String(type)==='ready' && findPlayer(room, pid)))
      return cb({ error: '觀戰中不能進行此操作' });
    let err;
    try { err = await act(room, pid, String(type), data || {}); } catch (e) { console.error(e); err = '伺服器錯誤'; }
    if (err === 'dissolved') return cb({ ok: true, dissolved: true });
    if (err) return cb({ error: err });
    if (rooms.has(room.code)) { armPhaseTimer(room); syncFloor(room); }
    broadcast(room); cb({ ok: true });
  });
  socket.on('resync', () => { socket.data.sent = null; socket.data.lastJ = null; const room = socket.data.room && rooms.get(socket.data.room); if (room) broadcast(room); });
  socket.on('emote', ({ e } = {}) => {
    const pid = socket.data.pid; const room = socket.data.room && rooms.get(socket.data.room);
    if (!room || !pid) return;
    if (e === support.SUPPORT_EMOTE) { if (!socket.data.supportEmote) return; }
    else if (!EMOTES.includes(e)) return;
    if (!room.members.has(pid) && !findPlayer(room, pid)) return;
    const now = Date.now(); if (now - (emoteAt.get(pid) || 0) < 1900) return; emoteAt.set(pid, now);
    io.to(room.code).emit('emote', { id: pubId(pid), e });
  });
  socket.on('table:say', ({ text } = {}, cb = () => {}) => {
    if (typeof cb !== 'function') cb = () => {};
    if (!allowBurst(socket, 'say', 6, 10000)) return cb({ error: '講得太密，等一陣' });
    const ctx = voiceCtx(socket);
    if (!ctx) return cb({ error: '你不在房間中' });
    if (!micMode(ctx.room)) return cb({ error: '麥克風模式未開啟' });
    if (!isSeatedPid(ctx.room, ctx.pid)) return cb({ error: '觀戰中不能輸入' });
    const cleaned = cleanSay(text);
    if (cleaned.error) return cb({ error: cleaned.error });
    const who = sayFrom(ctx.room, ctx.pid);
    if (!who) return cb({ error: '觀戰中不能輸入' });
    const line = { id: who.id, name: who.name, seat: who.seat, text: cleaned.text, t: Date.now() };
    ctx.room.says = (Array.isArray(ctx.room.says) ? ctx.room.says : []).concat(line).slice(-SAY_KEEP);
    broadcast(ctx.room);
    cb({ ok: true });
  });
  socket.on('pet:bubble', ({ text } = {}, cb = () => {}) => {
    if (typeof cb !== 'function') cb = () => {};
    if (!allowBurst(socket, 'bub', 4, 8000)) return cb({ error: '氣泡太密，等一陣' });
    const ctx = voiceCtx(socket);
    if (!ctx) return cb({ error: '你不在房間中' });
    if (!isSeatedPid(ctx.room, ctx.pid)) return cb({ error: '觀戰中不能發送' });
    const clean = companions.publicBubble(text);
    if (!clean) return cb({ error: '不能發送呢句' });
    ctx.room.bubbles = (Array.isArray(ctx.room.bubbles) ? ctx.room.bubbles : []).concat({ id: pubId(ctx.pid), text: clean, t: Date.now() }).slice(-8);
    broadcast(ctx.room);
    cb({ ok: true });
  });
  socket.on('voice:mic', ({ on } = {}, cb = () => {}) => {
    if (!allowBurst(socket, 'vm', 8, 10000)) return cb({ error: '操作太頻密' });
    const ctx = voiceCtx(socket);
    if (!ctx) return cb({ error: '你不在房間中' });
    if (!micMode(ctx.room)) return cb({ error: '麥克風模式未開啟' });
    const want = !!on;
    if (want && !isSeatedPid(ctx.room, ctx.pid)) return cb({ error: '觀戰中不能開咪' });
    const mode = voiceMode(ctx.room);
    if (want && mode === 'turn' && speechSkipped(ctx.room.game)) return cb({ error: '已連續兩次派隊不通過，現在不能發言' });
    const turn = floorActive(ctx.room);
    if (want && mode === 'turn' && turn && turn.speaker !== pubId(ctx.pid)) return cb({ error: '現在不是你的發言' });
    if (want && mode === 'hand' && ctx.room.voiceGrant !== pubId(ctx.pid)) return cb({ error: '等房主或隊長放麥' });
    const m = voiceBucket(ctx.room.code);
    if (want) m.set(ctx.pid, { on: true, sid: socket.id });
    else { m.delete(ctx.pid); if (!m.size) voicePub.delete(ctx.room.code); }
    io.to(ctx.room.code).emit('voice:state', { id: pubId(ctx.pid), on: want });
    const ice = iceConfig();
    cb({ ok: true, on: want, listeners: want ? roomSocketIds(ctx.room, ctx.pid) : [], roster: voiceRoster(ctx.room), iceServers: ice.iceServers, turn: ice.turn });
  });
  socket.on('voice:listen', (_, cb = () => {}) => {
    const ctx = voiceCtx(socket);
    if (!ctx) return cb({ error: '你不在房間中' });
    if (!micMode(ctx.room)) return cb({ error: '麥克風模式未開啟' });
    const id = pubId(ctx.pid);
    const m = voicePub.get(ctx.room.code);
    if (m && !speechSkipped(ctx.room.game)) for (const [pid, v] of m) {
      if (!v || !v.on || pid === ctx.pid) continue;
      const s = [...io.sockets.sockets.values()].find(x => x.id === v.sid && x.data.room === ctx.room.code);
      if (s) s.emit('voice:please-offer', { id });
    }
    const ice = iceConfig();
    cb({ ok: true, roster: voiceRoster(ctx.room), iceServers: ice.iceServers, turn: ice.turn });
  });
  socket.on('voice:signal', (msg = {}, cb = () => {}) => {
    if (typeof cb !== 'function') cb = () => {};
    if (!allowBurst(socket, 'vs', 40, 1000)) return cb({ error: '語音訊號太頻密' });
    const ctx = voiceCtx(socket);
    if (!ctx) return cb({ error: '你不在房間中' });
    if (!micMode(ctx.room)) return cb({ error: '麥克風模式未開啟' });
    if (speechSkipped(ctx.room.game)) return cb({ error: '已連續兩次派隊不通過，現在不能發言' });
    const kind = msg.kind;
    if (kind !== 'offer' && kind !== 'answer' && kind !== 'ice') return cb({ error: '無效訊號' });
    if (kind === 'offer') {
      const v = voicePub.get(ctx.room.code) && voicePub.get(ctx.room.code).get(ctx.pid);
      if (!v || !v.on || !isSeatedPid(ctx.room, ctx.pid)) return cb({ error: '請先開啟麥克風' });
    }
    const turn = floorActive(ctx.room);
    const mode = voiceMode(ctx.room);
    if (mode === 'turn' && turn) {
      const me = pubId(ctx.pid);
      if (kind === 'offer' && me !== turn.speaker) return cb({ error: '現在不是你的發言' });
      if (kind !== 'offer' && me !== turn.speaker && String(msg.to || '') !== turn.speaker) return cb({ error: '現在不是你的發言' });
    }
    if (mode === 'hand' && kind === 'offer' && pubId(ctx.pid) !== ctx.room.voiceGrant) return cb({ error: '等房主或隊長放麥' });
    const to = String(msg.to || '');
    const target = [...io.sockets.sockets.values()].find(s => s.data.room === ctx.room.code && s.data.pid && pubId(s.data.pid) === to);
    if (!target || target.id === socket.id) return cb({ error: '對方不在這個房間' });
    let sdp;
    if (kind !== 'ice') {
      if (typeof msg.sdp !== 'string' || msg.sdp.length < 8 || msg.sdp.length > 20000) return cb({ error: '缺少連線資料' });
      sdp = msg.sdp;
    }
    let candidate;
    if (kind === 'ice' && msg.candidate && typeof msg.candidate === 'object') {
      const cand = String(msg.candidate.candidate || '');
      if (!cand || cand.length > 1000) return cb({ error: '無效候選' });
      candidate = { candidate: cand, sdpMid: msg.candidate.sdpMid ?? null, sdpMLineIndex: msg.candidate.sdpMLineIndex ?? null };
    }
    target.emit('voice:signal', { from: pubId(ctx.pid), kind, sdp, candidate });
    cb({ ok: true });
  });
  socket.on('nearby', ({ lat, lng } = {}, cb = () => {}) => {
    if (!socket.data.pid) return cb({ error: '請先登入' });
    if (!allowBurst(socket, 'near', 8, 60000)) return cb({ error: '搜尋太頻密，請稍後再試' });
    const c = coarseCoord(lat, lng);
    if (!c) return cb({ error: '需要位置先可以搜尋附近房間' });
    cb({ ok: true, radiusKm: DISCOVER_RADIUS_KM, rooms: searchNearby(c) });
  });
  socket.on('disconnect', () => {
    const room = socket.data.room && rooms.get(socket.data.room);
    if (process.env.DEBUG_HOST) console.log('disc', socket.data.pid, socket.data.room, !!room, room && room.hostPid);
    if (!room) return;
    voiceDrop(room, socket.data.pid, socket.id);
    markMaybeOffline(room, socket.data.pid);
    // Keep a nearby listing across a socket drop. The host did not turn it
    // off, and another tab or an in-flight reconnect may still be in the room.
    // A disconnect, backgrounded app, or brief offline spell does not move
    // hostPid. Host changes only when someone transfers, seizes, leaves,
    // stands, is released, or abandons the seat.
    setTimeout(() => rooms.has(room.code) && broadcast(room), 100);
  });
});

setInterval(() => {
  const cutoff = Date.now() - 12 * 3600 * 1000;
  for (const [code, r] of rooms) if (r.touched < cutoff) { for (const p of seated(r)) pidRoom.delete(p.pid); dropRoom(code); }
}, 30 * 60 * 1000).unref();
setInterval(() => {
  const now = Date.now();
  for (const [code, pin] of [...discovery]) {
    const room = rooms.get(code);
    if (!room || !pin) { discovery.delete(code); continue; }
    expireDiscover(room, pin, now);
  }
}, 20000).unref();

async function flushRooms() {
  await Promise.all([...rooms.values()].map(r => db.saveRoom(r.code, roomSnapshot(r)).catch(() => {})));
  if (db.flush) db.flush();
}
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { flushRooms().finally(() => process.exit(0)); setTimeout(() => process.exit(0), 4000).unref(); });

db.init().then(async () => {
  try { const c = await db.findGMCandidates(); console.log('GM config: email=' + (process.env.GM_EMAIL || '-') + ' id=' + (process.env.GM_USER_ID || '-') + ' candidates=' + JSON.stringify(c.map(u => ({ id: u.id, username: u.username, name: u.name, email: u.email, google: u.google, gm: db.isGM({ ...u, google_sub: u.google ? 1 : null }) })))); } catch (e) { console.error('gm', e.message); }
  if (process.env.PURGE_TEST_DATA !== '0') { try { const r = await db.purgeTestData(); if (r.users) console.log('purged test data', JSON.stringify(r)); } catch (e) { console.error('purge', e.message); } }
}).then(restoreRooms).then(() => {
  server.listen(PORT, '0.0.0.0', () => console.log('HK阿瓦隆 on :' + PORT, 'db=' + db.mode()));
  // keep the free Render instance warm (it sleeps after 15 min idle); disable with KEEPALIVE=0
  const self = process.env.KEEPALIVE_URL || (process.env.RENDER_EXTERNAL_URL && process.env.RENDER_EXTERNAL_URL + '/healthz');
  if (self && process.env.KEEPALIVE !== '0') setInterval(() => fetch(self).catch(() => {}), 10 * 60 * 1000).unref();
}).catch(e => { console.error('DB init failed', e); process.exit(1); });

module.exports = { server, TEAM_SIZES, EVIL_COUNT, scoreGame };
