'use strict';
// 圓桌夥伴專屬動態系統 PetAnims（前端元件）。
// 輕量：全部動畫都係 CSS @keyframes，JS 只負責加／除 class、揀氣泡文字、
// 2 秒冷卻同埋眨眼計時。氣泡永遠開啟，唔設靜音開關。
// 氣泡文字絕不提及玩家真實陣營、身份或投票內容；結算觸發只喺自己隻
// 寵物上面播，唔會向其他玩家廣播。
(function () {
  var REDUCED = false;
  try { REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}

  // 內置後備設定：fetch 唔到 petAnimationsConfig.json 都用到。
  var FALLBACK = {
    version: 1,
    global: {
      bubbleCooldownMs: 2000, bubbleShowMs: 2600, clickJumpMs: 500, talkWiggleMs: 700,
      settlementNoteMap: {
        '靈感暴擊': { pet: 'owl', event: 'inspirationCrit' },
        '忠誠護衛': { pet: 'shiba', event: 'fullPartyVote' },
        '暗夜潛行': { pet: 'blackcat', event: 'settlementBonus' },
        '橫財就手': { pet: 'cat', event: 'coinDrop' },
        '聖杯加護': { pet: 'dragon', event: 'mvp' },
        '月光守護': { pet: 'bunny', event: 'moonlightGuard' },
        '蜜糖儲藏': { pet: 'hamster', event: 'honeyHoard' },
        '銀月嚎叫': { pet: 'moonwolf', event: 'moonHowl' },
        '星光祝福': { pet: 'fairy', event: 'inspirationCrit' }
      }
    },
    pets: {
      shiba: { id: 'shiba', name: '圓桌柴犬', rarity: 'R', skill: '忠誠護衛', cssClass: 'pa-shiba',
        idle: { breathMs: 2600, blinkMs: 3800 },
        click: { anim: 'paJump', bubbles: ['汪！', '守護你！', '一齊贏！'] },
        triggers: { fullPartyVote: { event: 'fullPartyVote', anim: 'paSalute', bubbles: ['忠誠護衛就位！', '滿編出發！', '交畀我啦！'] } } },
      blackcat: { id: 'blackcat', name: '暗影黑貓', rarity: 'R', skill: '暗夜潛行', cssClass: 'pa-blackcat',
        idle: { breathMs: 3000, blinkMs: 4200 },
        click: { anim: 'paJump', bubbles: ['喵～', '暗影出動！', '睇住你呀'] },
        triggers: {
          suspicion: { event: 'suspicion', anim: 'paSuspicion', bubbles: ['懷疑眼神', '係咪你呀？', '我睇住你'] },
          settlementBonus: { event: 'settlementBonus', anim: 'paSuspicion', bubbles: ['懷疑眼神', '有古怪…', '等我睇下'] }
        } },
      owl: { id: 'owl', name: '預言貓頭鷹', rarity: 'SR', skill: '預言光環', cssClass: 'pa-owl',
        idle: { breathMs: 2800, blinkMs: 3200 },
        click: { anim: 'paJump', bubbles: ['咕～', '預言話…', '靈感嚟啦！'] },
        triggers: { inspirationCrit: { event: 'inspirationCrit', anim: 'paStarlight', bubbles: ['靈感暴擊！', '預言成真！', '星光指引！'] } } },
      panda: { id: 'panda', name: '騎士小熊貓', rarity: 'SR', skill: '團隊鼓舞', cssClass: 'pa-panda',
        idle: { breathMs: 2400, blinkMs: 4000 },
        click: { anim: 'paJump', bubbles: ['加油！', '一齊衝！', '熊貓出擊！'] },
        triggers: { teammateJoin: { event: 'teammateJoin', anim: 'paCheer', bubbles: ['多位夥伴加入！', '團隊鼓舞！', '人多好辦事！'] } } },
      cat: { id: 'cat', name: '旺角招財貓', rarity: 'SSR', skill: '橫財就手', cssClass: 'pa-cat',
        idle: { breathMs: 3200, blinkMs: 3600 },
        click: { anim: 'paJump', bubbles: ['發財！', '招財進寶！', '旺角發大財！'] },
        triggers: { coinDrop: { event: 'coinDrop', anim: 'paLucky', bubbles: ['橫財就手！', '金幣紅包到！', '發財啦！'] } } },
      dragon: { id: 'dragon', name: '聖杯小龍', rarity: 'SSR', skill: '聖杯加護', cssClass: 'pa-dragon',
        idle: { breathMs: 2800, blinkMs: 4500 },
        click: { anim: 'paJump', bubbles: ['吼～', '聖杯加護！', '龍威！'] },
        triggers: {
          mvp: { event: 'mvp', anim: 'paMvp', bubbles: ['MVP！聖杯加護！', '本局 MVP！', '金冠加冕！'] },
          awaken: { event: 'awaken', anim: 'paMvp', bubbles: ['覺醒！', '聖杯之光！', '完全覺醒！'] }
        } },
      bunny: { id: 'bunny', name: '月光玉兔', rarity: 'R', skill: '月光守護', cssClass: 'pa-bunny',
        idle: { breathMs: 3000, blinkMs: 4000 },
        click: { anim: 'paJump', bubbles: ['月光守護你！', '蹦蹦！', '月光灑落～'] },
        triggers: { moonlightGuard: { event: 'moonlightGuard', anim: 'paMoonGlow', bubbles: ['月光守護！', '月光加護！', '守護全隊！'] } } },
      hamster: { id: 'hamster', name: '蜜糖倉鼠', rarity: 'R', skill: '蜜糖儲藏', cssClass: 'pa-hamster',
        idle: { breathMs: 2600, blinkMs: 3600 },
        click: { anim: 'paJump', bubbles: ['蜜糖滿滿！', '腮幫子塞滿晒！', '甜蜜蜜！'] },
        triggers: { honeyHoard: { event: 'honeyHoard', anim: 'paHoneyBounce', bubbles: ['蜜糖儲藏！', '金幣塞滿腮幫子！', '甜到漏！'] } } },
      moonwolf: { id: 'moonwolf', name: '銀月小狼', rarity: 'SR', skill: '銀月嚎叫', cssClass: 'pa-moonwolf',
        idle: { breathMs: 2800, blinkMs: 3800 },
        click: { anim: 'paJump', bubbles: ['嗷嗚～出發！', '月夜出動！', '跟住我！'] },
        triggers: {
          teammateJoin: { event: 'teammateJoin', anim: 'paHowl', bubbles: ['嗷嗚～！', '銀月嚎叫！', '夥伴集合！'] },
          moonHowl: { event: 'moonHowl', anim: 'paHowl', bubbles: ['嗷嗚～！', '銀月嚎叫！', '月夜鼓舞！'] }
        } },
      fairy: { id: 'fairy', name: '星光仙子', rarity: 'SR', skill: '星光祝福', cssClass: 'pa-fairy',
        idle: { breathMs: 2600, blinkMs: 3400 },
        click: { anim: 'paJump', bubbles: ['星光祝福你！', '星星眨眼～', '閃爍✦'] },
        triggers: { inspirationCrit: { event: 'inspirationCrit', anim: 'paFairyBurst', bubbles: ['星光祝福！', '靈感暴擊！', '星光眷顧！'] } } }
    }
  };

  // 觸發動畫名 → CSS class ＋持續時間（毫秒）。paMvp 額外加金色邊框。
  var TRG = {
    paSalute: { cls: 'pa-trg-salute', ms: 900 },
    paSuspicion: { cls: 'pa-trg-suspicion', ms: 1000 },
    paStarlight: { cls: 'pa-trg-starlight', ms: 1000 },
    paCheer: { cls: 'pa-trg-cheer', ms: 1100 },
    paLucky: { cls: 'pa-trg-lucky', ms: 1000 },
    paMvp: { cls: 'pa-trg-mvp', ms: 1200, frame: true },
    paMoonGlow: { cls: 'pa-trg-moonglow', ms: 1000 },
    paHoneyBounce: { cls: 'pa-trg-honey', ms: 1000 },
    paHowl: { cls: 'pa-trg-howl', ms: 1100 },
    paFairyBurst: { cls: 'pa-trg-fairy', ms: 1000 },
    paJump: { cls: 'pa-jump', ms: 500 }
  };
  var TRG_CLASSES = ['pa-trg-salute', 'pa-trg-suspicion', 'pa-trg-starlight', 'pa-trg-cheer', 'pa-trg-lucky', 'pa-trg-mvp', 'pa-trg-moonglow', 'pa-trg-honey', 'pa-trg-howl', 'pa-trg-fairy'];

  var config = FALLBACK;
  var configLoaded = false;
  var lastSettlement = null;
  var lastBubbleAt = {};   // petId -> 上次出氣泡嘅時間（2 秒冷卻防洗版）
  var talkState = {};      // seat key -> 講緊唔講緊（等 onMicTalk 做到冪等）
  var blinkTimer = null;

  function petCfg(id) { return (config.pets && config.pets[id]) || FALLBACK.pets[id] || null; }
  function cooldownMs() { return (config.global && config.global.bubbleCooldownMs) || 2000; }
  function bubbleShowMs() { return (config.global && config.global.bubbleShowMs) || 2600; }
  function pick(arr) {
    if (!arr || !arr.length) return '';
    return arr[Math.floor(Math.random() * arr.length) % arr.length];
  }
  function petIdOf(el) {
    if (!el) return '';
    if (el.dataset && el.dataset.pet) return String(el.dataset.pet);
    if (el.dataset && el.dataset.paPet) return String(el.dataset.paPet);
    var m = (el.className || '').match(/pa-(shiba|blackcat|owl|panda|cat|dragon|bunny|hamster|moonwolf|fairy)/);
    return m ? m[1] : '';
  }
  // 搵指定寵物嘅顯示元素：夥伴頁英雄優先，否則搵座位上嗰隻。
  function findPetEl(petId, myId) {
    if (!petId || typeof document === 'undefined') return null;
    var hero = document.querySelector('.hero-pet[data-pet="' + petId + '"]');
    if (hero) return hero;
    if (myId) {
      var mine = document.querySelector('.st[data-id="' + myId + '"] .mini-pet[data-pet="' + petId + '"]');
      if (mine) return mine;
    }
    return document.querySelector('.mini-pet[data-pet="' + petId + '"]');
  }
  function myPet() {
    var econ = window.__econ || null;
    if (!econ || !econ.equipped) return { id: '', stage: '' };
    var row = (econ.pets && econ.pets[econ.equipped]) || null;
    return { id: econ.equipped, stage: row ? (row.stage || 'young') : 'young' };
  }

  // ---- 設定檔 ----
  function loadConfig() {
    return fetch('/petAnimationsConfig.json').then(function (r) {
      if (!r.ok) throw new Error('config ' + r.status);
      return r.json();
    }).then(function (j) {
      if (j && j.pets) { config = j; configLoaded = true; }
      return config;
    }).catch(function () { return config; });
  }

  // ---- 氣泡（永遠開啟） ----
  // el：英雄寵物按鈕或迷你寵物 span。英雄就將氣泡放喺按鈕入面；座位就放喺
  // 成個座位 .st 入面（同原本 .pet-bub 一樣位置，唔會遮住咪同座位編號）。
  function showBubble(el, text) {
    if (!el || !text || typeof document === 'undefined') return null;
    var host = null;
    if (el.classList && el.classList.contains('hero-pet')) host = el;
    else if (el.classList && el.classList.contains('mini-pet')) host = el.closest ? (el.closest('.st') || el) : el;
    else host = el;
    if (!host) return null;
    var bub = host.querySelector(':scope > .pa-bub');
    if (!bub) {
      bub = document.createElement('span');
      bub.className = 'pa-bub';
      bub.setAttribute('aria-hidden', 'true');
      host.appendChild(bub);
    }
    bub.textContent = text;
    // 重新播出 pop 動畫：先熄咗佢再開返。
    bub.style.animation = 'none';
    void bub.offsetWidth;
    bub.style.animation = '';
    if (bub._hideT) clearTimeout(bub._hideT);
    bub._hideT = setTimeout(function () { if (bub.parentNode) bub.parentNode.removeChild(bub); }, bubbleShowMs());
    return bub;
  }
  // 2 秒冷卻：同一隻寵物 2 秒內唔會連出兩個氣泡，防洗版。動畫本身唔受限。
  function bubbleAllowed(petId) {
    var now = Date.now();
    var last = lastBubbleAt[petId] || 0;
    if (now - last < cooldownMs()) return false;
    lastBubbleAt[petId] = now;
    return true;
  }

  // ---- 點擊跳躍 ----
  function onPetClick(el) {
    if (!el) return;
    var petId = petIdOf(el);
    if (!petId) return;
    var cfg = petCfg(petId);
    el.classList.remove('pa-jump');
    void el.offsetWidth;
    el.classList.add('pa-jump');
    setTimeout(function () { el.classList.remove('pa-jump'); }, 550);
    if (cfg && cfg.click && cfg.click.bubbles && bubbleAllowed(petId)) {
      showBubble(el, pick(cfg.click.bubbles));
    }
  }

  // ---- 專屬觸發 ----
  function trigger(petId, event, el) {
    var cfg = petCfg(petId);
    if (!cfg || !cfg.triggers || !cfg.triggers[event]) return false;
    var def = cfg.triggers[event];
    var trg = TRG[def.anim];
    if (!trg) return false;
    el = el || findPetEl(petId, null);
    if (!el) return false;
    el.classList.remove('pa-jump');
    for (var i = 0; i < TRG_CLASSES.length; i++) el.classList.remove(TRG_CLASSES[i]);
    el.classList.remove('pa-mvp');
    void el.offsetWidth;
    el.classList.add(trg.cls);
    if (trg.frame) el.classList.add('pa-mvp');
    setTimeout(function () {
      el.classList.remove(trg.cls);
      if (trg.frame) el.classList.remove('pa-mvp');
    }, trg.ms + 60);
    if (def.bubbles && bubbleAllowed(petId)) showBubble(el, pick(def.bubbles));
    return true;
  }

  // ---- 麥克風講話微動（0.7s 循環，講緊先郁） ----
  // seatEl 係 .st 座位元素（voice.js 嗰邊每 200ms 叫一次）。做到冪等：
  // 狀態冇變就唔掂 DOM，等唔會每 200ms 都重設動畫。
  function onMicTalk(seatEl, speaking) {
    if (!seatEl) return;
    var key = (seatEl.dataset && (seatEl.dataset.id || seatEl.dataset.sid)) || '';
    var pet = seatEl.classList && seatEl.classList.contains('mini-pet')
      ? seatEl
      : seatEl.querySelector('.mini-pet');
    if (!pet) return;
    var want = !!speaking;
    if (talkState[key] === want && pet.classList.contains('pa-talk') === want) return;
    talkState[key] = want;
    pet.classList.toggle('pa-talk', want);
  }

  // ---- 隊友加入（熊貓鼓舞／銀月小狼嚎叫） ----
  // app.js 偵測到有攜帶夥伴嘅玩家新加入房間時叫呢個；只會喺自己裝備咗
  // 騎士小熊貓或銀月小狼嗰陣先播，唔係就靜靜哋唔做嘢。
  function onTeammateJoin() {
    var me = myPet();
    if (me.id === 'panda') return trigger('panda', 'teammateJoin', findPetEl('panda', null));
    if (me.id === 'moonwolf') return trigger('moonwolf', 'teammateJoin', findPetEl('moonwolf', null));
    return false;
  }

  // ---- 結算／MVP／金幣掉落 ----
  // data: { mvp, myId, winner, petRewards:[{id,coins,exp,diamonds,notes[]}], myPetId?, myPetStage? }
  // 只喺自己隻寵物上面播。notes 係伺服器 publicGrant 過濾過嘅安全文字。
  function onSettlement(data) {
    data = data || {};
    var me = myPet();
    var myPetId = data.myPetId || me.id;
    var myStage = data.myPetStage || me.stage;
    var myId = data.myId || '';
    if (!myPetId) return false;
    var el = findPetEl(myPetId, myId);
    if (!el) return false;
    var event = '';
    // 1) 自己攞 MVP ＋ 自己係聖杯小龍 → 金冠加冕。
    if (myPetId === 'dragon' && data.mvp && myId && data.mvp === myId) event = 'mvp';
    // 2) 聖杯小龍覺醒期 → 聖杯之光。
    if (!event && myPetId === 'dragon' && myStage === 'awaken') event = 'awaken';
    // 3) 結算備註關鍵字（伺服器 notes，例如「靈感暴擊」「橫財就手」）。
    if (!event && Array.isArray(data.petRewards)) {
      var row = null;
      for (var i = 0; i < data.petRewards.length; i++) {
        if (data.petRewards[i] && data.petRewards[i].id === myId) { row = data.petRewards[i]; break; }
      }
      if (row) {
        var map = (config.global && config.global.settlementNoteMap) || FALLBACK.global.settlementNoteMap;
        var notes = row.notes || [];
        for (var n = 0; n < notes.length && !event; n++) {
          var text = String(notes[n] || '');
          for (var k in map) {
            if (text.indexOf(k) !== -1 && map[k].pet === myPetId) { event = map[k].event; break; }
          }
        }
        // 招財貓後備：notes 冇關鍵字但有金幣／鑽石掉落，都當係招財觸發。
        if (!event && myPetId === 'cat' && ((row.coins || 0) > 0 || (row.diamonds || 0) > 0)) event = 'coinDrop';
      }
    }
    if (!event) return false;
    lastSettlement = data;
    return trigger(myPetId, event, el);
  }

  // ---- 眨眼計時器 ----
  // 每 600ms 掃一次畫面上嘅寵物顯示元素（英雄＋座位迷你寵物），到咗該寵物
  // 嘅 blinkMs 就輕輕縮一下（pa-blink，0.18s）。減少動態模式下唔眨眼。
  function blinkTick() {
    if (REDUCED || (typeof document !== 'undefined' && document.hidden)) return;
    var els = document.querySelectorAll('.hero-pet[data-pet], .mini-pet[data-pet]');
    var now = Date.now();
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var petId = petIdOf(el);
      var cfg = petCfg(petId);
      if (!cfg || !cfg.idle || !cfg.idle.blinkMs) continue;
      var last = Number(el.dataset.paBlinkAt || 0);
      if (now - last < cfg.idle.blinkMs) continue;
      el.dataset.paBlinkAt = String(now);
      el.classList.remove('pa-blink');
      void el.offsetWidth;
      el.classList.add('pa-blink');
      (function (target) {
        setTimeout(function () { target.classList.remove('pa-blink'); }, 220);
      })(el);
    }
  }
  function startBlinkTimer() {
    if (blinkTimer || REDUCED) return;
    blinkTimer = setInterval(blinkTick, 600);
  }

  var PetAnims = {
    version: 1,
    config: config,
    configLoaded: function () { return configLoaded; },
    loadConfig: loadConfig,
    trigger: trigger,
    onPetClick: onPetClick,
    showBubble: showBubble,
    onMicTalk: onMicTalk,
    onTeammateJoin: onTeammateJoin,
    onSettlement: onSettlement,
    lastSettlement: function () { return lastSettlement; },
    petCfg: petCfg,
    findPetEl: findPetEl
  };
  window.PetAnims = PetAnims;

  // 一載入就試攞設定檔（攞唔到就用內置後備），同時開眨眼計時。
  try { loadConfig(); } catch (e) {}
  try { startBlinkTimer(); } catch (e) {}
})();
