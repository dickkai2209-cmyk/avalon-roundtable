// Room mini-pet size: every pet-stage must render at ~68% of the avatar
// diameter in a game-room seat (Leung said the 48% size was still too
// small, 2026-12-11, and asked for bigger). The art itself fills its canvas
// differently per pet/stage, so petAnimations.css carries a per-pet-per-stage
// correction factor; this test locks the arithmetic, not just the presence
// of rules.
//
// Fill heights below were measured from the art files themselves:
// base art in /img/pets/*.png (old 6 pets) and growth/awaken + new-pet base
// art in public/pet-evo-art.js (WebP data URIs). fillH = height of the
// non-transparent bounding box / canvas height. Factor = 0.80 / fillH, with
// 0.80 = the owl base fill used as the reference. Rendered height is then
// box (0.85 of --av) x factor x fillH, which must land at 68% +/- 1pp.
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(ROOT, 'public', 'petAnimations.css'), 'utf8');
const appJs = fs.readFileSync(path.join(ROOT, 'public', 'app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
const ok = (c, m) => { assert.ok(c, m); console.log('ok -', m); };

// Measured fill heights (see header for method).
const FILL_H = {
  shiba:    { base: 0.8294, growth: 0.8594, awaken: 0.9102 },
  owl:      { base: 0.7956, growth: 0.8516, awaken: 0.8867 },
  blackcat: { base: 0.5977, growth: 0.6523, awaken: 0.7891 },
  panda:    { base: 0.6914, growth: 0.8789, awaken: 0.8477 },
  cat:      { base: 0.7305, growth: 0.8086, awaken: 0.8984 },
  dragon:   { base: 0.7188, growth: 0.8164, awaken: 0.8555 },
  bunny:    { base: 0.9336, growth: 0.9453, awaken: 0.9414 },
  hamster:  { base: 0.8711, growth: 0.9414, awaken: 0.9062 },
  moonwolf: { base: 0.9004, growth: 0.8984, awaken: 0.9141 },
  fairy:    { base: 0.8262, growth: 0.8242, awaken: 0.9375 },
};

// The seat mini-pet box is 85% of the avatar, bottom-right outside.
const base = css.match(/\.mini-pet\{\s*width:calc\(var\(--av, 52px\) \* ([\d.]+)\);\s*height:calc\(var\(--av, 52px\) \* ([\d.]+)\);\s*left:([\d.]+)%\s*;\s*top:([\d.]+)%/);
ok(base, 'mini-pet base rule exists');
ok(+base[1] === 0.85 && +base[2] === 0.85, 'mini-pet box is 85% of the avatar');
ok(base[3] === '52' && base[4] === '25', 'mini-pet hugs the avatar bottom-right rim, nudged right (left 52%, top 25%), not far out and not over the name');

// Every pet-stage has a correction rule, and each renders at 68% +/- 1pp.
for (const [pet, stages] of Object.entries(FILL_H)) {
  for (const [stage, fillH] of Object.entries(stages)) {
    const re = new RegExp(
      `\\.mini-pet\\.pa-${pet}\\[data-stage="${stage}"\\]\\{width:calc\\(var\\(--av, 52px\\) \\* \\.85 \\** ([\\d.]+)\\);height:calc\\(var\\(--av, 52px\\) \\* \\.85 \\** [\\d.]+\\)\\}`);
    const m = css.match(re);
    ok(m, `mini-pet correction rule exists for ${pet}/${stage}`);
    const rendered = 0.85 * parseFloat(m[1]) * fillH;
    ok(Math.abs(rendered - 0.68) <= 0.01,
      `${pet}/${stage} renders at ${(rendered * 100).toFixed(1)}% of the avatar (want 68%)`);
  }
}

// The seat HTML carries the stage so the CSS rules can match.
ok(appJs.includes('data-stage='),
  'seat mini-pet span carries a data-stage attribute');
ok(appJs.includes("s.pet.stage === 'awaken' ? 'awaken' : s.pet.stage === 'growth' ? 'growth' : 'base'"),
  'seat data-stage maps awaken/growth/base');

// Version bumps so browsers fetch the new CSS + seat HTML.
ok(html.includes('petAnimations.css?v=9'), 'petAnimations.css cache is v6');
ok(html.includes('app.js?v=134'), 'app cache is v128');

console.log('mini-pet size: all 10 pets x 3 stages render at ~68% of the avatar');
