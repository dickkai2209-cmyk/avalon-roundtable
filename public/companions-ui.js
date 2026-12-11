'use strict';
// Companion pages. Currency changes go through /api/companions. The + pills do not start a payment.
(() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const comma = (n) => String(n ?? 0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  let econ = null;
  let busy = false;
  const mutedKey = 'cc.bubblesOff';

  function bubblesMuted() { try { return localStorage.getItem(mutedKey) === '1'; } catch (e) { return false; } }
  function toggleBubbles() { try { localStorage.setItem(mutedKey, bubblesMuted() ? '0' : '1'); } catch (e) {} }
  // Display-only: the black cat's "懷疑眼神" bubble gets a distinctive 👀
  // wherever it is shown. The server bubble value stays exactly '懷疑眼神'
  // (BUBBLES / publicBubble untouched) so settlement and records are unaffected.
  function bubbleText(t) { return t === '懷疑眼神' ? '👀 懷疑眼神' : t; }
  function blurbText(b) { return String(b || '').split('懷疑眼神').join('👀懷疑眼神'); }

  function petMeta(id) {
    return ((econ && econ.catalog && econ.catalog.pets) || []).find(p => p.id === id) || { id, name: id, rarity: '', art: id, skill: '', blurb: '', goldBase: 0, goldAwake: 0 };
  }
  function stageName(stage) { return stage === 'awaken' ? '覺醒期' : stage === 'growth' ? '成長期' : '幼年期'; }
  // Evolution art: Lv.20 growth and Lv.40 awaken use their own images.
  function stageArt(id, stage) {
    if (stage === 'awaken') return id + '-awaken';
    if (stage === 'growth') return id + '-growth';
    return id;
  }
  // Resolve an art key to a display URL. Growth/awaken art ships as WebP
  // data URIs in pet-evo-art.js (binary PNGs cannot go through the
  // text-only push route); base art loads from /img/pets/, except the 4
  // new pets (bunny/hamster/moonwolf/fairy), whose base art also ships
  // in pet-evo-art.js because their PNGs are not on the live site.
  function petSrc(art) {
    const evo = window.PET_EVO_ART && window.PET_EVO_ART[art];
    return evo || ('/img/pets/' + art + '.png');
  }
  function rate(id, stage) {
    const p = petMeta(id);
    if (stage === 'awaken') return p.goldAwake;
    if (stage === 'growth') return (p.goldBase || 0) + 5;
    return p.goldBase || 0;
  }
  // EXP needed for the next level (mirrors the server's expToNext).
  function expNext(level) { return level >= 30 ? null : 100 + (level - 1) * 40; }

  // Per-pet detail: the hero (equipped pet) and the detail sheet share this
  // stats block — EXP bar, hunger and intimacy bars, and the boxed bonus.
  // The three actions live in petActsHtml so the hero can stack them
  // vertically at the top-right while the detail sheet keeps its row.
  let detailId = null;
  function petStatsHtml(id, row, meta, target) {
    const next = expNext(row.level);
    const expPct = next ? Math.min(100, Math.round(row.exp / next * 100)) : 100;
    return `<div class="bars">
        <div class="barline exp"><span>EXP</span><span class="track"><i style="width:${expPct}%"></i></span><b>${row.exp} / ${next == null ? '滿級' : next}</b></div>
        <div class="barline hunger"><span>🍲 飽食度</span><span class="track"><i style="width:${row.hunger}%"></i></span><b>${row.hunger}%</b></div>
        <div class="barline love"><span>❤️ 親密度</span><span class="track"><i style="width:${row.intimacy}%"></i></span><b>${row.intimacy}%</b></div>
      </div>
      <div class="bonus-box">
        <div>加成屬性：對局金幣 +${rate(id, row.stage)}%</div>
        <div>特殊技能：${esc(meta.skill)}（${esc(blurbText(meta.blurb))}）</div>
      </div>`;
  }
  // The three pet actions — feed / pet / evolve-preview. Buttons show
  // only their main labels (no grey subtext). `vertical` stacks them for
  // the hero card's top-right; the detail sheet keeps the horizontal row.
  // Handlers are unchanged: feed posts op 'use', pet posts op 'pet'
  // (daily 3-times limit enforced server-side), evolve opens the preview.
  function petActsHtml(id, row, target, vertical) {
    const petAttr = target ? ` data-pet="${esc(id)}"` : '';
    return `<div class="petacts${vertical ? ' col' : ''}">
        <button type="button" data-a="petact" data-op="use" data-item="royal_feed"${petAttr}><b>餵食飼料</b></button>
        <button type="button" data-a="petact" data-op="pet"${petAttr}><b>撫摸互動</b></button>
        <button type="button" data-a="petact" data-op="evolve" data-pet="${esc(id)}"><b>升星進化</b></button>
      </div>`;
  }
  // Evolution preview: tapping 升星進化 shows the next two stages
  // (growth then awaken for a base pet; awaken only for a growth pet)
  // with art, requirements and cost, before the player confirms.
  const EVO_STAGES = {
    growth: { stage: 'growth', lv: 20, love: 60, coins: 500, shards: 10, note: '外型變少少' },
    awaken: { stage: 'awaken', lv: 40, love: 90, coins: 2000, shards: 30, note: '外型更成熟 · 解鎖金色發言邊框' }
  };
  function evolvePreviewHtml(id) {
    const row = econ && econ.pets[id];
    const meta = id ? petMeta(id) : null;
    if (!meta || !row) return '<div class="card">未有這隻夥伴</div>';
    const next = row.stage === 'awaken' ? [] : row.stage === 'growth' ? [EVO_STAGES.awaken] : [EVO_STAGES.growth, EVO_STAGES.awaken];
    if (!next.length) return `<div class="pdetail"><div class="pd-head"><img src="${esc(petSrc(stageArt(meta.art, row.stage)))}" alt="${esc(meta.name)}"><div><h2>${esc(meta.name)}</h2><div class="tiny muted">已經覺醒</div></div></div><p class="center">已經係最高階段，冇得再進化。</p></div>`;
    const isGm = !!(econ && econ.gm);
    const haveShards = (row.shards || 0) + (econ.universal || 0);
    const cards = next.map((s, i) => {
      const okLv = row.level >= s.lv, okLove = row.intimacy >= s.love, okCoins = isGm || (econ.coins || 0) >= s.coins, okShards = isGm || haveShards >= s.shards;
      const ok = okLv && okLove && okCoins && okShards;
      return `<div class="evo-stage${i === 0 ? ' next' : ''}">
        <img src="${esc(petSrc(stageArt(meta.art, s.stage)))}" alt="${esc(stageName(s.stage))}">
        <div class="grow"><b>${i === 0 ? '下一階段' : '再之後'} · ${esc(stageName(s.stage))}</b>
        <div class="tiny">對局金幣 +${rate(id, s.stage)}% · ${esc(s.note)}</div>
        <div class="tiny ${okLv ? '' : 'need'}">等級 Lv.${s.lv}${okLv ? ' ✓' : `（而家 Lv.${row.level}）`}</div>
        <div class="tiny ${okLove ? '' : 'need'}">親密度 ${s.love}%${okLove ? ' ✓' : `（而家 ${row.intimacy}%）`}</div>
        <div class="tiny ${okCoins ? '' : 'need'}">金幣 ${isGm ? 'GM 免費' : comma(s.coins)}${okCoins ? ' ✓' : `（而家 ${comma(econ.coins || 0)}）`}</div>
        <div class="tiny ${okShards ? '' : 'need'}">碎片 ${isGm ? 'GM 免費' : s.shards + ' 塊'}${okShards ? ' ✓' : `（而家 ${haveShards} 塊）`}</div></div>
        ${i === 0 ? `<span class="evo-state">${ok ? '可以進化' : '條件未夠'}</span>` : ''}
      </div>`;
    }).join('<div class="evo-arrow">↓</div>');
    const first = next[0];
    const canNext = row.level >= first.lv && row.intimacy >= first.love && (isGm || (econ.coins || 0) >= first.coins) && (isGm || haveShards >= first.shards);
    return `<div class="pdetail"><div class="pd-head"><img src="${esc(petSrc(stageArt(meta.art, row.stage)))}" alt="${esc(meta.name)}"><div><h2>${esc(meta.name)} · 進化預覽</h2><div class="tiny muted">而家 Lv.${row.level} · ${esc(stageName(row.stage))}</div></div></div>
      ${cards}
      <button type="button" class="btn wide" data-a="petact" data-op="evolveconfirm" data-pet="${esc(id)}"${canNext ? '' : ' disabled'}>${canNext ? `確認進化去${stageName(first.stage)}` : '條件未夠，未可以進化'}</button>
      <button type="button" class="btn ghost wide" data-a="petact" data-op="backtodetail" data-pet="${esc(id)}">返回</button>
    </div>`;
  }
  function openEvolvePreview(id) {
    if (!econ || !id) return;
    modalOpen(evolvePreviewHtml(id));
  }
  function petDetailHtml(id) {
    const row = econ && econ.pets[id];
    const meta = id ? petMeta(id) : null;
    if (!meta) return '<div class="card">未有這隻夥伴</div>';
    // Unowned pets open a locked preview instead of nothing: the card is
    // tappable so the player can see the pet and how to get it.
    if (!row) return `<div class="pdetail">
      <div class="pd-head"><img src="${esc(petSrc(meta.art))}" alt="${esc(meta.name)}"><div><h2>${esc(meta.name)} <span class="rarity ${esc(meta.rarity)}">${esc(meta.rarity)}</span></h2><div class="tiny muted">未擁有</div></div></div>
      <div class="bonus-box">
        <div>特殊技能：${esc(meta.skill)}（${esc(blurbText(meta.blurb))}）</div>
        <div>對局金幣加成：+${esc(String(meta.goldBase))}%（覺醒後 +${esc(String(meta.goldAwake))}%）</div>
      </div>
      <p class="tiny muted center">未擁有呢隻夥伴，喺聖杯商城抽蛋有機會獲得。</p>
      <button type="button" class="btn wide" data-a="go" data-v="shop">去商城抽蛋</button>
    </div>`;
    const isOut = econ.equipped === id;
    return `<div class="pdetail">
      <div class="pd-head"><img src="${esc(petSrc(stageArt(meta.art, row.stage)))}" alt="${esc(meta.name)}"><div><h2>${esc(meta.name)} <span class="rarity ${esc(meta.rarity)}">${esc(meta.rarity)}</span></h2><div class="tiny muted">Lv.${row.level} · ${esc(stageName(row.stage))}${isOut ? ' · 出戰中' : ''}</div></div></div>
      ${petStatsHtml(id, row, meta, true)}
      ${petActsHtml(id, row, true)}
    </div>`;
  }
  // The main app script runs inside an IIFE, so its openModal/closeModal
  // are NOT globals — companions-ui.js must reach them via window.__av.
  // (That is why tapping a collection pet did nothing before: the typeof
  // check on the bare name silently failed and the detail never opened.)
  function modalOpen(html) {
    const fn = (window.__av && window.__av.openModal) || (typeof openModal === 'function' ? openModal : null);
    if (fn) fn(html, () => {});
  }
  function modalClose() {
    const fn = (window.__av && window.__av.closeModal) || (typeof closeModal === 'function' ? closeModal : null);
    if (fn) fn();
  }
  function openPetDetail(id) {
    if (!econ || !id) return;
    detailId = id;
    modalOpen(petDetailHtml(id));
  }
  function closePetDetail() {
    detailId = null;
    modalClose();
  }
  function refreshPetDetail() {
    if (!detailId) return;
    const sheet = document.querySelector('#sheet');
    if (!sheet || !sheet.innerHTML) { detailId = null; return; }
    sheet.innerHTML = petDetailHtml(detailId);
  }

  async function authed(url, opt) {
    if (typeof ensureSession === 'function') await ensureSession();
    const token = localStorage.getItem('cc.token') || '';
    const headers = Object.assign({ 'content-type': 'application/json' }, token ? { authorization: 'Bearer ' + token } : {});
    const r = await fetch(url, Object.assign({}, opt || {}, { headers }));
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || '請求失敗');
    return j;
  }
  async function load() {
    try {
      econ = await authed('/api/companions');
      window.__econ = econ;
      if (typeof render === 'function') render();
    } catch (e) {}
  }

  async function act(op, data) {
    // Tapping a pet in the collection equips it directly — no popup sheet.
    // The hero at the top already shows the equipped pet's stats and the
    // feed / pet / evolve buttons, so the detail sheet is not needed for
    // owned pets. Unowned pets still open the locked preview.
    if (op === 'detail') {
      const id = data && data.pet;
      if (id && econ && econ.pets && econ.pets[id]) {
        if (econ.equipped !== id) {
          try {
            const r = await authed('/api/companions', { method: 'POST', body: JSON.stringify({ op: 'equip', pet: id }) });
            econ = r; window.__econ = r;
          } catch (e) { /* equip failed; stay on current pet */ }
        }
        if (typeof render === 'function') render();
        return;
      }
      openPetDetail(id); return;
    }
    // Back from the evolve preview to the pet detail sheet.
    if (op === 'backtodetail') { openPetDetail(data && data.pet); return; }
    // preview posts the real evolve.
    if (op === 'evolve') { openEvolvePreview(data && data.pet); return; }
    // Buying first shows a confirm sheet (name, price, balance); the
    // confirm inside posts the real buy. Cancel just closes the sheet.
    if (op === 'buy') { openBuyConfirm(data && data.item); return; }
    if (op === 'buycancel') { modalClose(); return; }
    if (busy) return;
    busy = true;
    try {
      if (op === 'pull') { await hatchPull(data); return; }
      const serverOp = op === 'evolveconfirm' ? 'evolve' : op === 'buyconfirm' ? 'buy' : op;
      const body = Object.assign({}, data || {}, { op: serverOp });
      const r = await authed('/api/companions', { method: 'POST', body: JSON.stringify(body) });
      econ = r;
      window.__econ = r;
      if (typeof toast === 'function') toast('已更新', 'ok');
      if (typeof render === 'function') render();
      // Keep the open detail sheet in step: actions in it update its numbers
      // live; equipping from it closes it (the pet becomes the hero behind).
      // A confirmed purchase closes the confirm sheet.
      if (op === 'buyconfirm') modalClose();
      else if (op === 'equip' && detailId) closePetDetail();
      else if (detailId) refreshPetDetail();
    } catch (e) {
      closeHatch();
      if (typeof toast === 'function') toast(e.message || '未能完成', 'bad');
    } finally { busy = false; }
  }

  // Blind-box hatch: the egg shakes, cracks, splits open, then the result
  // pops out. The draw itself is decided server-side; the animation only
  // paces the reveal (at least ~1.9s) so a slow network never shortens it
  // and a fast one never leaves the egg hanging.
  // The hatch runs in its own full-screen overlay, not the shared modal:
  // the pull is charged server-side even when the shared modal is busy or
  // unavailable, so the animation and the prize reveal must never depend
  // on it. Rarity colours the split flash and the reveal headline.
  const EGG_SRC = 'data:image/jpeg;base64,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';
  let hatchEl = null;
  let hatchOv = null;
  let hatchRevealed = false;
  let hatchTimers = [];
  function hatchHtml(count) {
    return `<div class="hatch">
      <h2>${count === 10 ? '十連孵化' : '單次孵化'}</h2>
      <div class="hatch-body"><div class="hegg shake">
        <img class="hegg-whole" src="${EGG_SRC}" alt="金蛋">
        <svg class="hegg-cracks" viewBox="0 0 160 150" aria-hidden="true">
          <path d="M72 28 L84 40 L76 52 L90 62 L82 74" />
          <path d="M98 34 L88 46 L100 54" />
          <path d="M64 32 L54 44 L62 54" />
        </svg>
        <div class="hegg-half top"><img src="${EGG_SRC}" alt=""></div>
        <div class="hegg-half bot"><img src="${EGG_SRC}" alt=""></div>
        <div class="hegg-flash"></div>
      </div>
      <p class="hatch-txt">孵化中…</p></div>
    </div>`;
  }
  function hatchTimersClear() { hatchTimers.forEach(clearTimeout); hatchTimers = []; }
  function openHatchOv(count) {
    closeHatch();
    const ov = document.createElement('div');
    ov.className = 'hatch-ov';
    ov.innerHTML = `<div class="hatch-card${count === 10 ? ' ten' : ''}">${hatchHtml(count)}</div>`;
    ov.addEventListener('click', (e) => { if (e.target === ov && hatchRevealed) closeHatch(); });
    document.body.appendChild(ov);
    hatchOv = ov;
    hatchRevealed = false;
    hatchEl = ov.querySelector('.hatch-card');
    const egg = hatchEl && hatchEl.querySelector('.hegg');
    if (egg) {
      hatchTimers.push(setTimeout(() => egg.classList.add('crack'), 900));
      hatchTimers.push(setTimeout(() => { egg.classList.remove('shake'); egg.classList.add('split'); }, 1500));
    }
  }
  function closeHatch() {
    hatchTimersClear();
    if (hatchOv && hatchOv.parentNode) hatchOv.parentNode.removeChild(hatchOv);
    hatchOv = null;
    hatchEl = null;
    hatchRevealed = false;
  }
  function bestRarity(r) {
    const rolls = (r.result && r.result.rolls) || [];
    let best = 'ITEM';
    for (const x of rolls) {
      if (x.item) continue;
      if (x.rarity === 'SSR') return 'SSR';
      if (x.rarity === 'SR') best = 'SR';
      else if (x.rarity === 'R' && best !== 'SR') best = 'R';
    }
    return best;
  }
  function hatchCard(x, delayS) {
    if (x.item) {
      const it = ((econ && econ.catalog && econ.catalog.items) || []).find(t => t.id === x.item) || { name: x.item };
      const art = { royal_feed: 'feed', exp_potion: 'potion', double_gold: 'double', veto_pack: 'veto', universal_shard: 'shard' }[x.item] || 'starter';
      return `<div class="hcard ITEM" style="animation-delay:${delayS}s"><img src="/img/shop/${art}.svg" alt="${esc(it.name)}"><b>${esc(it.name)}</b><span class="rarity ITEM">道具</span><em>×${x.qty}</em></div>`;
    }
    const m = petMeta(x.pet);
    const dup = x.duplicate ? '<em>重複 +10碎</em>' : (x.guaranteed ? '<em>保底</em>' : (x.pity ? '<em>大保底</em>' : ''));
    return `<div class="hcard ${esc(x.rarity)}" style="animation-delay:${delayS}s"><img src="${esc(petSrc(m.art))}" alt="${esc(m.name)}"><b>${esc(m.name)}</b><span class="rarity ${esc(x.rarity)}">${esc(x.rarity)}</span>${dup}</div>`;
  }
  function revealHatch(r) {
    if (!hatchEl) return;
    const rolls = (r.result && r.result.rolls) || [];
    const body = hatchEl.querySelector('.hatch-body');
    if (!body) return;
    const counts = {};
    rolls.forEach(x => { const k = x.item ? '道具' : x.rarity; counts[k] = (counts[k] || 0) + 1; });
    const best = bestRarity(r);
    const summary = rolls.length > 1
      ? `<p class="hatch-sum">${['SSR', 'SR', 'R', '道具'].filter(k => counts[k]).map(k => `${k} ×${counts[k]}`).join(' · ')}</p>`
      : '';
    const bestLine = best === 'SSR' ? '<p class="hatch-best rar-SSR">✦ SSR 出現！ ✦</p>'
      : best === 'SR' ? '<p class="hatch-best rar-SR">✦ SR 出現！ ✦</p>' : '';
    body.innerHTML = `${bestLine}<div class="hatch-res ${rolls.length > 1 ? 'ten' : 'one'}">${rolls.map((x, i) => hatchCard(x, rolls.length > 1 ? 0 : 0.12 * i)).join('')}</div>${summary}<p class="tiny muted">保底計數 ${r.pity}</p><button class="btn" id="hatch-ok">收好</button>`;
    hatchRevealed = true;
    const b = body.querySelector('#hatch-ok');
    if (b) b.onclick = () => closeHatch();
  }
  async function hatchPull(data) {
    const count = data && data.count === 10 ? 10 : 1;
    const cost = count === 10 ? 4500 : 500;
    // GM never pays: the server makes pulls free, so the client-side coin
    // check must not block a GM ten-pull when their shown balance is low.
    if (econ && !econ.gm && econ.coins < cost) throw new Error(count === 10 ? '金幣不足，十連要 4,500' : '金幣不足，單抽要 500');
    const t0 = Date.now();
    openHatchOv(count);
    try {
      const r = await authed('/api/companions', { method: 'POST', body: JSON.stringify({ op: 'pull', count }) });
      econ = r;
      window.__econ = r;
      // Colour the split flash by the best rarity drawn, before it fires.
      if (hatchOv) hatchOv.classList.add('rar-' + bestRarity(r));
      const wait = Math.max(0, 1900 - (Date.now() - t0));
      await new Promise(res => setTimeout(res, wait));
      revealHatch(r);
    } catch (e) {
      closeHatch();
      throw e;
    }
    if (typeof render === 'function') render();
  }

  // Bottom nav: one unified refined line-icon set (same 24px grid, same
  // 1.8px stroke, round caps) so the five tabs read as one family. The old
  // text glyphs (⌂ ✦ ▣ ◈ ☺) rendered inconsistently — the smiley even
  // became a yellow emoji on some phones.
  const NAV_ICON = {
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 11.5 12 4l8 7.5"/><path d="M6 10.2V20h12v-9.8"/><path d="M10 20v-5.5h4V20"/><path d="M16.5 5.5v3"/></svg>',
    pets: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><ellipse cx="12" cy="15.5" rx="4.4" ry="3.6"/><ellipse cx="5.8" cy="11" rx="1.6" ry="2.1" transform="rotate(-18 5.8 11)"/><ellipse cx="9.4" cy="8.2" rx="1.6" ry="2.1" transform="rotate(-6 9.4 8.2)"/><ellipse cx="14.6" cy="8.2" rx="1.6" ry="2.1" transform="rotate(6 14.6 8.2)"/><ellipse cx="18.2" cy="11" rx="1.6" ry="2.1" transform="rotate(18 18.2 11)"/></svg>',
    bag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 8h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/><path d="M9 13.5h6v3.5a1.5 1.5 0 0 1-1.5 1.5h-3A1.5 1.5 0 0 1 9 17z"/></svg>',
    shop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 9 5.5 4.5h13L19.5 9"/><path d="M4.5 9a2.3 2.3 0 0 0 4.6 0 2.3 2.3 0 0 0 4.6 0 2.3 2.3 0 0 0 4.6 0"/><path d="M5.5 11.5V20h13v-8.5"/><path d="M10 20v-5h4v5"/></svg>',
    me: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="3.6"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>'
  };
  function nav(cur) {
    const tabs = [['home', '大廳', 'home'], ['pets', '夥伴', 'pets'], ['bag', '背包', 'bag'], ['shop', '商城', 'shop'], ['home', '我的', 'me']];
    return `<nav class="petnav">${tabs.map(([v, n, k], i) => `<button type="button" data-a="go" data-v="${v}" class="${(i === 4 ? cur === 'home' : cur === v) ? 'on' : ''}"><i>${NAV_ICON[k]}</i>${n}</button>`).join('')}</nav>`;
  }
  function pills() {
    if (!econ) return '';
    // GM never pays, so the stored balance is meaningless: show ∞, the
    // same way the main top bar (currencyPills in app.js) does for GM.
    // Non-GM players still see their real stored balance.
    const coins = econ.gm ? '∞' : comma(econ.coins);
    const gems = econ.gm ? '∞' : comma(econ.diamonds);
    return `<div class="curbar"><span class="cur gold"><i aria-hidden="true"></i><b>${coins}</b><button type="button" data-a="curplus" aria-label="金幣說明">+</button></span><span class="cur gem"><i aria-hidden="true"></i><b>${gems}</b><button type="button" data-a="curplus" aria-label="鑽石說明">+</button></span></div>`;
  }

  function petsHtml() {
    const id = econ && econ.equipped;
    const row = id && econ.pets[id];
    const meta = id ? petMeta(id) : null;
    const owned = econ ? Object.keys(econ.pets) : [];
    const all = (econ && econ.catalog && econ.catalog.pets) || [];
    const hero = row ? `<section class="pet-hero">
      <div class="hero-top">
        <h2>當前出戰 · ${esc(meta.name)} <span class="rarity ${esc(meta.rarity)}">${esc(meta.rarity)}</span> Lv.${row.level}</h2>
        ${petActsHtml(id, row, false, true)}
      </div>
      <div class="stage">
        <button type="button" class="hero-pet pa-${esc(id)}" data-a="petjump" data-pet="${esc(id)}" aria-label="拍一拍"><img src="${esc(petSrc(stageArt(meta.art, row.stage)))}" alt="${esc(meta.name)}"></button>
      </div>
      ${petStatsHtml(id, row, meta, false)}
    </section>` : '<div class="card">未有出戰夥伴</div>';
    // Collection is sorted by rarity: SSR first, then SR, then R.
    // Catalog order is kept within the same rarity.
    const RARITY_RANK = { SSR: 0, SR: 1, R: 2 };
    const sorted = [...all].sort((a, b) => (RARITY_RANK[a.rarity] ?? 9) - (RARITY_RANK[b.rarity] ?? 9));
    const cells = sorted.map(p => {
      const have = econ.pets[p.id];
      return `<button type="button" class="${id === p.id ? 'on' : ''} ${have ? '' : 'lock'}" data-a="petact" data-op="detail" data-pet="${esc(p.id)}"><span class="rarity ${esc(p.rarity)} cell-rarity">${esc(p.rarity)}</span><img src="${esc(petSrc(have ? stageArt(p.art, have.stage) : p.art))}" alt="" loading="lazy" decoding="async"><span>${esc(p.name)}</span></button>`;
    }).join('');
    return `<div class="petpage">${pills()}${hero}<h3 class="colhead">我的夥伴庫（${owned.length}/${all.length}）</h3><div class="collect">${cells}</div>${nav('pets')}</div>`;
  }

  function bagHtml() {
    const items = econ.items || {};
    // Bag rows reuse the shop art so every item has a fitting icon.
    const BAG_ART = { feed: '/img/shop/feed.svg?v=3', potion: '/img/shop/potion.svg?v=2', double: '/img/shop/double.svg?v=3', mvp_badge: '/img/shop/mvp.svg?v=2', rename: '/img/shop/rename.svg?v=2', neon: '/img/shop/neon.svg?v=3', camelot: '/img/shop/camelot.svg?v=3', shard: '/img/shop/shard.svg?v=2', frame: '/img/shop/frame.svg?v=3' };
    const bagIc = (k) => `<span class="bag-ic"><img src="${BAG_ART[k] || '/img/shop/backpack.svg?v=2'}" alt="" loading="lazy" decoding="async"></span>`;
    const rows = [
      ['feed', '皇室寵物飼料', items.feed, 'use', 'royal_feed'],
      ['potion', '高濃經驗藥水', items.potion, 'use', 'exp_potion'],
      ['double', '雙倍金幣卡', items.double, 'use', 'double_gold'],
      ['mvp_badge', 'MVP 榮耀徽章', items.mvp_badge, '', ''],
      ['rename', '改名契約', items.rename, '', ''],
    ];
    const list = rows.map(([k, name, n, op, item]) => `<div class="bag-row">${bagIc(k)}<div class="grow"><b>${name}</b><div class="tiny muted">持有 ${n || 0}</div></div>${op && n ? `<button type="button" class="btn sm" data-a="petact" data-op="${op}" data-item="${item}">使用</button>` : `<em>${n ? '已收入' : '未有'}</em>`}</div>`).join('');
    const cloths = [['neon', '霓虹夜色桌布'], ['camelot', '卡美洛金紋桌布']].map(([id, name]) => `<div class="bag-row">${bagIc(id)}<div class="grow"><b>${name}</b><div class="tiny muted">${econ.cloths && econ.cloths[id] ? '已擁有 · 房主可喺房間套用' : '未擁有'}</div></div></div>`).join('');
    const frames = Object.entries(econ.frames || {}).filter(([, on]) => on).map(([id]) => `<span class="price">${esc(id)}</span>`).join(' ') || '<span class="tiny muted">未有裝扮</span>';
    return `<div class="petpage">${pills()}<div class="bag-list">${list}${cloths}<div class="bag-row">${bagIc('shard')}<div class="grow"><b>萬能碎片</b><div class="tiny muted">${econ.universal || 0} 塊，進化時自動補上</div></div></div><div class="bag-row">${bagIc('frame')}<div class="grow"><b>裝扮</b><div>${frames}</div></div></div><div class="bag-row">${bagIc('double')}<div class="grow"><b>下場雙倍</b><div class="tiny muted">已預留 ${econ.pendingDouble || 0} 張</div></div></div></div>${nav('bag')}</div>`;
  }

  const SHOP_ART = {
    royal_feed: '/img/shop/feed.svg?v=3', double_gold: '/img/shop/double.svg?v=3', grail_frame: '/img/shop/frame.svg?v=3', neon_cloth: '/img/shop/neon.svg?v=3',
    exp_potion: '/img/shop/potion.svg?v=2', veto_pack: '/img/shop/veto.svg?v=2', mvp_badge: '/img/shop/mvp.svg?v=2', universal_shard: '/img/shop/shard.svg?v=2',
    cat_ear: '/img/shop/catear.svg?v=2', merlin_hat: '/img/shop/hat.svg?v=2', sword_fx: '/img/shop/sword.svg?v=2', lady_bubble: '/img/shop/bubble.svg?v=2',
    camelot_cloth: '/img/shop/camelot.svg?v=3', rename: '/img/shop/rename.svg?v=2', starter_pack: '/img/shop/starter.svg?v=2',
  };
  const SHOP_LABEL = { neon_cloth: '旺角霓虹桌布', camelot_cloth: '卡美洛金紋桌布' };
  const SHOP_FIRST = ['royal_feed', 'double_gold', 'grail_frame', 'neon_cloth'];
  const SHOP_REST = ['exp_potion', 'veto_pack', 'mvp_badge', 'universal_shard', 'cat_ear', 'merlin_hat', 'sword_fx', 'lady_bubble', 'camelot_cloth', 'rename', 'starter_pack'];
  function goodCard(it) {
    const unit = it.currency === 'diamonds' ? '鑽石' : '金幣';
    const kind = it.currency === 'diamonds' ? 'gem' : 'coin';
    const name = SHOP_LABEL[it.id] || it.name;
    const art = SHOP_ART[it.id] || '/img/shop/starter.svg?v=2';
    // Unaffordable cards are greyed out and disabled so a tap can never
    // spend money the player does not have (the server re-checks anyway).
    // GM never pays (the server makes buys free), so a GM always affords
    // even when the shown balance is below the price.
    const bal = it.currency === 'diamonds' ? (econ.diamonds || 0) : (econ.coins || 0);
    const afford = econ.gm || bal >= it.cost;
    return `<button type="button" data-a="petact" data-op="buy" data-item="${esc(it.id)}"${afford ? '' : ' disabled class="cant"'}><span class="gic"><img src="${art}" alt="" loading="lazy" decoding="async"></span><b>${esc(name)}</b><span class="price ${kind}">${econ.gm ? 'GM 免費' : comma(it.cost) + ' ' + unit}</span>${afford ? '' : `<span class="cant-note">${it.currency === 'diamonds' ? '鑽石不足' : '金幣不足'}</span>`}</button>`;
  }
  // Purchase confirmation: tapping a shop card shows name, price and
  // current balance first; only the confirm inside posts the real buy.
  function buyConfirmHtml(it) {
    const unit = it.currency === 'diamonds' ? '鑽石' : '金幣';
    const bal = it.currency === 'diamonds' ? (econ.diamonds || 0) : (econ.coins || 0);
    const art = SHOP_ART[it.id] || '/img/shop/starter.svg?v=2';
    const name = SHOP_LABEL[it.id] || it.name;
    return `<div class="pdetail"><div class="pd-head"><img src="${esc(art)}" alt=""><div><h2>確認購買</h2><div class="tiny muted">${esc(name)}</div></div></div>
      <div class="bonus-box">${econ.gm ? '<div>價格：GM 免費</div><div>GM 買嘢唔扣錢，餘額不變</div>' : `<div>價格：${comma(it.cost)} ${unit}</div><div>你而家有：${comma(bal)} ${unit}</div><div>買完剩低：${comma(bal - it.cost)} ${unit}</div>`}</div>
      <button type="button" class="btn wide" data-a="petact" data-op="buyconfirm" data-item="${esc(it.id)}">確認購買</button>
      <button type="button" class="btn ghost wide" data-a="petact" data-op="buycancel">取消</button></div>`;
  }
  function openBuyConfirm(itemId) {
    if (!econ || !itemId) return;
    const it = ((econ.catalog && econ.catalog.items) || []).find(x => x.id === itemId);
    if (!it) return;
    modalOpen(buyConfirmHtml(it));
  }
  function shopHtml() {
    const catalog = (econ.catalog && econ.catalog.items) || [];
    const byId = Object.fromEntries(catalog.map(it => [it.id, it]));
    const cards = SHOP_FIRST.concat(SHOP_REST).map(id => byId[id]).filter(Boolean).map(goodCard).join('');
    return `<div class="petpage"><section class="shop-box">
      <h2>阿瓦隆神秘聖杯盲盒 <span class="up">機率UP!</span></h2>
      <div class="eggrow">
        <figure><img src="/img/pets/cat.png" alt=""><figcaption>旺角招財貓<div class="rarity SSR">SSR</div></figcaption></figure>
        <figure class="eggfig"><img class="eggart" src="${EGG_SRC}" alt=""></figure>
        <figure><img src="/img/pets/dragon.png" alt=""><figcaption>聖杯小龍<div class="rarity SSR">SSR</div></figcaption></figure>
      </div>
      <p class="small">每次抽蛋必得夥伴或道具，10連保底 SR+</p>
      <div class="pulls">
        <button type="button" class="one" data-a="petact" data-op="pull" data-count="1">單次孵化<small>${econ.gm ? 'GM 免費' : '500 金幣'}</small></button>
        <button type="button" class="ten" data-a="petact" data-op="pull" data-count="10">十連孵化<small>${econ.gm ? 'GM 免費 · 必得SR+' : '4,500 金幣 · 9折 · 必得SR+'}</small></button>
      </div>
      <details class="rates">
        <summary>機率公示</summary>
        <div class="rate-row"><span class="rarity SSR">SSR</span><span class="grow">旺角招財貓、聖杯小龍</span><b>3%</b></div>
        <div class="rate-row"><span class="rarity SR">SR</span><span class="grow">預言貓頭鷹、騎士小熊貓</span><b>30%</b></div>
        <div class="rate-row"><span class="rarity R">R</span><span class="grow">圓桌柴犬、暗影黑貓</span><b>50%</b></div>
        <div class="rate-row"><span class="rarity ITEM">道具</span><span class="grow">飼料 ×3、經驗藥水、雙倍金幣卡、迴避卡、萬能碎片 ×3</span><b>17%</b></div>
        <p class="tiny muted">每 50 抽必中 SSR（大保底）· 十連必得 SR 或以上夥伴</p>
      </details>
    </section>
    <h3 class="colhead"><img src="/img/shop/gift.svg?v=2" alt="" loading="lazy" decoding="async"> 特惠道具 &amp; 裝扮</h3>
    <div class="goods">${cards}<button type="button" data-a="petact" data-op="claim"><span class="gic"><img src="/img/shop/daily.svg?v=2" alt="" loading="lazy" decoding="async"></span><b>每日免費補給包</b><span class="price coin">50 金幣 + 1 飼料</span></button></div>
    <p class="tiny muted shop-pity">保底計數 ${econ.pity || 0}/50 · SSR 3%</p>
    ${nav('shop')}</div>`;
  }

  function mount(app, which) {
    if (!econ) { app.innerHTML = '<div class="card center muted">載入中…</div>'; load(); return; }
    app.innerHTML = which === 'bag' ? bagHtml() : which === 'shop' ? shopHtml() : petsHtml();
  }

  document.addEventListener('click', (e) => {
    const jump = e.target.closest('[data-a="petjump"]');
    if (jump) {
      const hero = document.querySelector('.hero-pet');
      if (!hero) return;
      // 拍一拍：有 PetAnims 就用佢（跳躍＋氣泡，2 秒冷卻防洗版）；冇就用返舊嘅手動跳躍。
      if (window.PetAnims && PetAnims.onPetClick) { try { PetAnims.onPetClick(hero); return; } catch (err) {} }
      hero.classList.remove('jump'); void hero.offsetWidth; hero.classList.add('jump');
    }
  });

  window.AvalonPets = {
    mount, load, bubblesMuted, toggleBubbles, bubbleText,
    act(op, el) {
      const data = {};
      if (el && el.item) data.item = el.item;
      if (el && el.pet) data.pet = el.pet;
      if (el && el.count) data.count = Number(el.count);
      if (op === 'pull') data.count = data.count === 10 ? 10 : 1;
      return act(op, data);
    },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(load, 400));
  else setTimeout(load, 400);
})();
