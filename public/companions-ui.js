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

  function petMeta(id) {
    return ((econ && econ.catalog && econ.catalog.pets) || []).find(p => p.id === id) || { id, name: id, rarity: '', art: id, skill: '', blurb: '', goldBase: 0, goldAwake: 0 };
  }
  function stageName(stage) { return stage === 'awaken' ? '覺醒期' : stage === 'growth' ? '成長期' : '幼年期'; }
  function rate(id, stage) {
    const p = petMeta(id);
    if (stage === 'awaken') return p.goldAwake;
    if (stage === 'growth') return (p.goldBase || 0) + 5;
    return p.goldBase || 0;
  }
  // EXP needed for the next level (mirrors the server's expToNext).
  function expNext(level) { return level >= 30 ? null : 100 + (level - 1) * 40; }

  // Per-pet detail: the hero (equipped pet) and the detail sheet share this
  // stats block — EXP bar, hunger and intimacy bars, the boxed bonus, and
  // the three actions. When target is true the actions carry data-pet so
  // they act on the viewed pet, not the equipped one.
  let detailId = null;
  function petStatsHtml(id, row, meta, target) {
    const next = expNext(row.level);
    const expPct = next ? Math.min(100, Math.round(row.exp / next * 100)) : 100;
    const petAttr = target ? ` data-pet="${esc(id)}"` : '';
    return `<div class="bars">
        <div class="barline exp"><span>EXP</span><span class="track"><i style="width:${expPct}%"></i></span><b>${row.exp} / ${next == null ? '滿級' : next}</b></div>
        <div class="barline hunger"><span>🍲 飽食度</span><span class="track"><i style="width:${row.hunger}%"></i></span><b>${row.hunger}%</b></div>
        <div class="barline love"><span>❤️ 親密度</span><span class="track"><i style="width:${row.intimacy}%"></i></span><b>${row.intimacy}%</b></div>
      </div>
      <div class="bonus-box">
        <div>加成屬性：對局金幣 +${rate(id, row.stage)}%</div>
        <div>特殊技能：${esc(meta.skill)}（${esc(meta.blurb)}）</div>
      </div>
      <div class="petacts">
        <button type="button" data-a="petact" data-op="use" data-item="royal_feed"${petAttr}><b>餵食飼料</b><small>飽食 +30 · EXP +50</small></button>
        <button type="button" data-a="petact" data-op="pet"${petAttr}><b>撫摸互動</b><small>每日首 3 次</small></button>
        <button type="button" data-a="petact" data-op="evolve" data-pet="${esc(id)}"><b>升星進化</b><small>${row.stage === 'awaken' ? '已覺醒' : row.stage === 'growth' ? '覺醒期' : '成長期'}</small></button>
      </div>`;
  }
  function petDetailHtml(id) {
    const row = econ && econ.pets[id];
    const meta = id ? petMeta(id) : null;
    if (!row || !meta) return '<div class="card">未有這隻夥伴</div>';
    const isOut = econ.equipped === id;
    return `<div class="pdetail">
      <div class="pd-head"><img src="/img/pets/${esc(meta.art)}.png" alt="${esc(meta.name)}"><div><h2>${esc(meta.name)} <span class="rarity ${esc(meta.rarity)}">${esc(meta.rarity)}</span></h2><div class="tiny muted">Lv.${row.level} · ${esc(stageName(row.stage))}${isOut ? ' · 出戰中' : ''}</div></div></div>
      ${petStatsHtml(id, row, meta, true)}
      ${isOut ? '' : `<button type="button" class="btn wide" data-a="petact" data-op="equip" data-pet="${esc(id)}">出戰呢隻夥伴</button>`}
    </div>`;
  }
  function openPetDetail(id) {
    if (!econ || !econ.pets[id]) return;
    detailId = id;
    if (typeof openModal === 'function') openModal(petDetailHtml(id), () => {});
  }
  function closePetDetail() {
    detailId = null;
    if (typeof closeModal === 'function') closeModal();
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
    // Opening a pet detail sheet is a view, not a server action.
    if (op === 'detail') { openPetDetail(data && data.pet); return; }
    if (busy) return;
    busy = true;
    try {
      if (op === 'pull') { await hatchPull(data); return; }
      const body = Object.assign({ op }, data || {});
      const r = await authed('/api/companions', { method: 'POST', body: JSON.stringify(body) });
      econ = r;
      window.__econ = r;
      if (typeof toast === 'function') toast('已更新', 'ok');
      if (typeof render === 'function') render();
      // Keep the open detail sheet in step: actions in it update its numbers
      // live; equipping from it closes it (the pet becomes the hero behind).
      if (op === 'equip' && detailId) closePetDetail();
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
  const EGG_SRC = '/img/shop/egg.svg?v=2';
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
          <path d="M62 62 L78 74 L70 88 L86 96 L80 112" />
          <path d="M96 66 L86 78 L98 86" />
          <path d="M70 60 L58 70 L64 82" />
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
    ov.innerHTML = `<div class="hatch-card">${hatchHtml(count)}</div>`;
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
  function hatchCard(x, i) {
    if (x.item) {
      const it = ((econ && econ.catalog && econ.catalog.items) || []).find(t => t.id === x.item) || { name: x.item };
      const art = { royal_feed: 'feed', exp_potion: 'potion', double_gold: 'double', veto_pack: 'veto', universal_shard: 'shard' }[x.item] || 'starter';
      return `<div class="hcard ITEM" style="animation-delay:${0.12 * (i || 0)}s"><img src="/img/shop/${art}.svg" alt="${esc(it.name)}"><b>${esc(it.name)}</b><span class="rarity ITEM">道具</span><em>×${x.qty}</em></div>`;
    }
    const m = petMeta(x.pet);
    const dup = x.duplicate ? '<em>重複 · 轉化為 10 碎片</em>' : (x.guaranteed ? '<em>保底</em>' : (x.pity ? '<em>大保底</em>' : ''));
    return `<div class="hcard ${esc(x.rarity)}" style="animation-delay:${0.12 * (i || 0)}s"><img src="/img/pets/${esc(m.art)}.png" alt="${esc(m.name)}"><b>${esc(m.name)}</b><span class="rarity ${esc(x.rarity)}">${esc(x.rarity)}</span>${dup}</div>`;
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
    body.innerHTML = `${bestLine}<div class="hatch-res ${rolls.length > 1 ? 'ten' : 'one'}">${rolls.map((x, i) => hatchCard(x, i)).join('')}</div>${summary}<p class="tiny muted">保底計數 ${r.pity}</p><button class="btn" id="hatch-ok">收好</button>`;
    hatchRevealed = true;
    const b = body.querySelector('#hatch-ok');
    if (b) b.onclick = () => closeHatch();
  }
  async function hatchPull(data) {
    const count = data && data.count === 10 ? 10 : 1;
    const cost = count === 10 ? 4500 : 500;
    if (econ && econ.coins < cost) throw new Error(count === 10 ? '金幣不足，十連要 4,500' : '金幣不足，單抽要 500');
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

  function nav(cur) {
    const tabs = [['home', '大廳', '⌂'], ['pets', '夥伴', '✦'], ['bag', '背包', '▣'], ['shop', '商城', '◈'], ['home', '我的', '☺']];
    return `<nav class="petnav">${tabs.map(([v, n, ic], i) => `<button type="button" data-a="go" data-v="${v}" class="${(i === 4 ? cur === 'home' : cur === v) ? 'on' : ''}"><i>${ic}</i>${n}</button>`).join('')}</nav>`;
  }
  function pills() {
    if (!econ) return '';
    return `<div class="curbar"><span class="cur gold"><i aria-hidden="true"></i><b>${comma(econ.coins)}</b><button type="button" data-a="curplus" aria-label="金幣說明">+</button></span><span class="cur gem"><i aria-hidden="true"></i><b>${comma(econ.diamonds)}</b><button type="button" data-a="curplus" aria-label="鑽石說明">+</button></span></div>`;
  }

  function petsHtml() {
    const id = econ && econ.equipped;
    const row = id && econ.pets[id];
    const meta = id ? petMeta(id) : null;
    const owned = econ ? Object.keys(econ.pets) : [];
    const all = (econ && econ.catalog && econ.catalog.pets) || [];
    const hero = row ? `<section class="pet-hero">
      <h2>當前出戰 · ${esc(meta.name)} <span class="rarity ${esc(meta.rarity)}">${esc(meta.rarity)}</span> Lv.${row.level}</h2>
      <span class="livepill">待機動態中</span>
      <div class="stage">
        <button type="button" class="hero-pet" data-a="petjump" aria-label="拍一拍"><img src="/img/pets/${esc(meta.art)}.png" alt="${esc(meta.name)}"><i class="lid"></i></button>
      </div>
      ${petStatsHtml(id, row, meta, false)}
    </section>
    <h3 class="colhead">動態動作一覽</h3>
    <div class="cycles">
      <button type="button" class="c1" data-a="petjump"><img src="/img/pets/${esc(meta.art)}.png" alt=""><span>待機</span></button>
      <button type="button" class="c2" data-a="petact" data-op="pet"><img src="/img/pets/${esc(meta.art)}.png" alt=""><span>觸摸喜悅</span></button>
      <button type="button" class="c3" data-a="petact" data-op="use" data-item="royal_feed"><img src="/img/pets/${esc(meta.art)}.png" alt=""><span>餵食飽餐</span></button>
      <button type="button" class="c4"><img src="/img/pets/${esc(meta.art)}.png" alt=""><span>局後勝利</span></button>
    </div>` : '<div class="card">未有出戰夥伴</div>';
    const cells = all.map(p => {
      const have = econ.pets[p.id];
      return `<button type="button" class="${id === p.id ? 'on' : ''} ${have ? '' : 'lock'}" data-a="petact" data-op="detail" data-pet="${esc(p.id)}" ${have ? '' : 'disabled'}><img src="/img/pets/${esc(p.art)}.png" alt=""><span>${esc(p.name)}</span></button>`;
    }).join('');
    return `<div class="petpage">${pills()}${hero}<h3 class="colhead">我的夥伴庫（${owned.length}/${all.length}）</h3><div class="collect">${cells}</div>${nav('pets')}</div>`;
  }

  function bagHtml() {
    const items = econ.items || {};
    const rows = [
      ['feed', '皇室寵物飼料', items.feed, 'use', 'royal_feed'],
      ['potion', '高濃經驗藥水', items.potion, 'use', 'exp_potion'],
      ['double', '雙倍金幣卡', items.double, 'use', 'double_gold'],
      ['mvp_badge', 'MVP 榮耀徽章', items.mvp_badge, '', ''],
      ['rename', '改名契約', items.rename, '', ''],
    ];
    const list = rows.map(([k, name, n, op, item]) => `<div class="bag-row"><div class="grow"><b>${name}</b><div class="tiny muted">持有 ${n || 0}</div></div>${op && n ? `<button type="button" class="btn sm" data-a="petact" data-op="${op}" data-item="${item}">使用</button>` : `<em>${n ? '已收入' : '未有'}</em>`}</div>`).join('');
    const cloths = [['neon', '霓虹夜色桌布'], ['camelot', '卡美洛金紋桌布']].map(([id, name]) => `<div class="bag-row"><div class="grow"><b>${name}</b><div class="tiny muted">${econ.cloths && econ.cloths[id] ? '已擁有 · 房主可喺房間套用' : '未擁有'}</div></div></div>`).join('');
    const frames = Object.entries(econ.frames || {}).filter(([, on]) => on).map(([id]) => `<span class="price">${esc(id)}</span>`).join(' ') || '<span class="tiny muted">未有裝扮</span>';
    return `<div class="petpage">${pills()}<div class="bag-list">${list}${cloths}<div class="bag-row"><div class="grow"><b>萬能碎片</b><div class="tiny muted">${econ.universal || 0} 塊，進化時自動補上</div></div></div><div class="bag-row"><div class="grow"><b>裝扮</b><div>${frames}</div></div></div><div class="bag-row"><div class="grow"><b>下場雙倍</b><div class="tiny muted">已預留 ${econ.pendingDouble || 0} 張</div></div></div></div>${nav('bag')}</div>`;
  }

  const SHOP_ART = {
    royal_feed: '/img/shop/feed.svg?v=2', double_gold: '/img/shop/double.svg?v=2', grail_frame: '/img/shop/frame.svg?v=2', neon_cloth: '/img/shop/neon.svg?v=2',
    exp_potion: '/img/shop/potion.svg', veto_pack: '/img/shop/veto.svg', mvp_badge: '/img/shop/mvp.svg', universal_shard: '/img/shop/shard.svg',
    cat_ear: '/img/shop/catear.svg', merlin_hat: '/img/shop/hat.svg', sword_fx: '/img/shop/sword.svg', lady_bubble: '/img/shop/bubble.svg',
    camelot_cloth: '/img/shop/camelot.svg?v=2', rename: '/img/shop/rename.svg', starter_pack: '/img/shop/starter.svg',
  };
  const SHOP_LABEL = { neon_cloth: '旺角霓虹桌布', camelot_cloth: '卡美洛金紋桌布' };
  const SHOP_FIRST = ['royal_feed', 'double_gold', 'grail_frame', 'neon_cloth'];
  const SHOP_REST = ['exp_potion', 'veto_pack', 'mvp_badge', 'universal_shard', 'cat_ear', 'merlin_hat', 'sword_fx', 'lady_bubble', 'camelot_cloth', 'rename', 'starter_pack'];
  function goodCard(it) {
    const unit = it.currency === 'diamonds' ? '鑽石' : '金幣';
    const kind = it.currency === 'diamonds' ? 'gem' : 'coin';
    const name = SHOP_LABEL[it.id] || it.name;
    const art = SHOP_ART[it.id] || '/img/shop/starter.svg';
    return `<button type="button" data-a="petact" data-op="buy" data-item="${esc(it.id)}"><span class="gic"><img src="${art}" alt=""></span><b>${esc(name)}</b><span class="price ${kind}">${comma(it.cost)} ${unit}</span></button>`;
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
        <button type="button" class="one" data-a="petact" data-op="pull" data-count="1">單次孵化<small>500 金幣</small></button>
        <button type="button" class="ten" data-a="petact" data-op="pull" data-count="10">十連孵化<small>4,500 金幣 · 9折 · 必得SR+</small></button>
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
    <h3 class="colhead"><img src="/img/shop/gift.svg" alt=""> 特惠道具 &amp; 裝扮</h3>
    <div class="goods">${cards}<button type="button" data-a="petact" data-op="claim"><span class="gic"><img src="/img/shop/daily.svg" alt=""></span><b>每日免費補給包</b><span class="price coin">50 金幣 + 1 飼料</span></button></div>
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
      if (hero) { hero.classList.remove('jump'); void hero.offsetWidth; hero.classList.add('jump'); }
    }
  });

  window.AvalonPets = {
    mount, load, bubblesMuted, toggleBubbles,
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
