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
    if (busy) return;
    busy = true;
    try {
      const body = Object.assign({ op }, data || {});
      const r = await authed('/api/companions', { method: 'POST', body: JSON.stringify(body) });
      econ = r;
      window.__econ = r;
      if (r && r.result && r.result.rolls) {
        const lines = r.result.rolls.map(x => `${petMeta(x.pet).name} ${x.rarity}${x.duplicate ? ' · 轉碎片' : ''}${x.guaranteed ? ' · 保底' : ''}${x.pity ? ' · 大保底' : ''}`).join('<br>');
        if (typeof openModal === 'function') openModal(`<h2>抽蛋結果</h2><div class="small">${lines}</div><p class="tiny muted">保底計數 ${r.pity}</p><button class="btn" id="ok">收好</button>`, el => { const b = el.querySelector('#ok'); if (b) b.onclick = closeModal; });
      } else if (typeof toast === 'function') toast('已更新', 'ok');
      if (typeof render === 'function') render();
    } catch (e) {
      if (typeof toast === 'function') toast(e.message || '未能完成', 'bad');
    } finally { busy = false; }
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
        <div class="call l1"><b>呼吸微動</b>Gentle Breathing</div>
        <div class="call l2"><b>待機循環</b>Idle Loop</div>
        <div class="call r1"><b>眨眼同擺頭</b>Blink &amp; Head Tilt</div>
        <div class="call r2"><b>羽翼扇動</b>Soft Wing Flaps</div>
        <button type="button" class="hero-pet" data-a="petjump" aria-label="拍一拍"><img src="/img/pets/${esc(meta.art)}.png" alt="${esc(meta.name)}"><i class="lid"></i></button>
      </div>
      <div class="bars">
        <div class="barline hunger"><span>飽食度</span><span class="track"><i style="width:${row.hunger}%"></i></span><b>${row.hunger}%</b></div>
        <div class="barline love"><span>親密度</span><span class="track"><i style="width:${row.intimacy}%"></i></span><b>${row.intimacy}%</b></div>
      </div>
      <p class="tiny muted">${esc(stageName(row.stage))} · 金幣加成 +${rate(id, row.stage)}% · ${esc(meta.skill)}：${esc(meta.blurb)}</p>
      <div class="petacts">
        <button type="button" data-a="petact" data-op="use" data-item="royal_feed"><b>餵食飼料</b><small>飽食 +30 · EXP +50</small></button>
        <button type="button" data-a="petact" data-op="pet"><b>撫摸互動</b><small>每日首 3 次</small></button>
        <button type="button" data-a="petact" data-op="evolve" data-pet="${esc(id)}"><b>升星進化</b><small>${row.stage === 'awaken' ? '已覺醒' : row.stage === 'growth' ? '覺醒期' : '成長期'}</small></button>
      </div>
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
      return `<button type="button" class="${id === p.id ? 'on' : ''} ${have ? '' : 'lock'}" data-a="petact" data-op="equip" data-pet="${esc(p.id)}" ${have ? '' : 'disabled'}><img src="/img/pets/${esc(p.art)}.png" alt=""><span>${esc(p.name)}</span></button>`;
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
    royal_feed: '/img/shop/feed.svg', double_gold: '/img/shop/double.svg', grail_frame: '/img/shop/frame.svg', neon_cloth: '/img/shop/neon.svg',
    exp_potion: '/img/shop/potion.svg', veto_pack: '/img/shop/veto.svg', mvp_badge: '/img/shop/mvp.svg', universal_shard: '/img/shop/shard.svg',
    cat_ear: '/img/shop/catear.svg', merlin_hat: '/img/shop/hat.svg', sword_fx: '/img/shop/sword.svg', lady_bubble: '/img/shop/bubble.svg',
    camelot_cloth: '/img/shop/camelot.svg', rename: '/img/shop/rename.svg', starter_pack: '/img/shop/starter.svg',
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
        <figure class="eggfig"><img class="eggart" src="/img/shop/egg.svg" alt=""></figure>
        <figure><img src="/img/pets/dragon.png" alt=""><figcaption>聖杯小龍<div class="rarity SSR">SSR</div></figcaption></figure>
      </div>
      <p class="small">每次抽蛋必得夥伴或碎片，10連保底 SR+</p>
      <div class="pulls">
        <button type="button" class="one" data-a="petact" data-op="pull" data-count="1">單次孵化<small>500 金幣</small></button>
        <button type="button" class="ten" data-a="petact" data-op="pull" data-count="10">十連孵化<small>4,500 金幣 必得SR+</small></button>
      </div>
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
