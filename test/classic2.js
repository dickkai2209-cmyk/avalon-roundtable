// 經典2 (classic2): free skin, original art paths, and a saved selection that survives /api/me.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
const root = path.join(__dirname, '..');
const ROLES = ['merlin', 'percival', 'servant', 'unfaithful', 'assassin', 'morgana', 'mordred', 'oberon', 'minion', 'lancelot_good', 'lancelot_evil', 'sorcerer_good', 'sorcerer_evil'];

function webpSize(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') throw new Error('not webp');
  const tag = buf.toString('ascii', 12, 16);
  if (tag === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
  if (tag === 'VP8 ') {
    const start = 20;
    return { w: buf.readUInt16LE(start + 6) & 0x3fff, h: buf.readUInt16LE(start + 8) & 0x3fff };
  }
  if (tag === 'VP8L') {
    const bits = buf.readUInt32LE(21);
    return { w: (bits & 0x3fff) + 1, h: ((bits >> 14) & 0x3fff) + 1 };
  }
  throw new Error('unknown webp ' + tag);
}

const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');
assert(html.includes('style.css?v=116') && html.includes('app.js?v=126'), 'style cache is 115 and app cache is 124');
assert(!html.includes('app.js?v=117') && !html.includes('app.js?v=109') && !html.includes('app.js?v=117') && !html.includes('app.js?v=109') && !html.includes('app.js?v=117') && !html.includes('app.js?v=109') && !html.includes('app.js?v=117') && !html.includes('app.js?v=109') && !html.includes('style.css?v=105') && !html.includes('style.css?v=105') && !html.includes('style.css?v=105'), 'previous style cache 96 and app cache 93 are not reused');

const imgDir = path.join(root, 'public/img');
for (const role of ROLES) {
  const full = fs.readFileSync(path.join(imgDir, role + '_classic2.webp'));
  const thumb = fs.readFileSync(path.join(imgDir, role + '_classic2_t.webp'));
  const a = webpSize(full), b = webpSize(thumb);
  assert(a.w === 864 && a.h === 1152, role + ' master stays 864×1152 (' + a.w + '×' + a.h + ')');
  assert(b.w === 160 && b.h === 160, role + ' thumb is 160×160 (' + b.w + '×' + b.h + ')');
  assert(full.length > 20000 && thumb.length > 1000, role + ' art files are not empty placeholders');
}
assert(!fs.existsSync(path.join(imgDir, 'servant_male_classic2.webp')), '忠臣 經典2 does not reuse the servant_male filename');
for (const role of ['pastor', 'troublemaker', 'liar']) {
  assert(fs.existsSync(path.join(imgDir, role + '.webp')) && fs.existsSync(path.join(imgDir, role + '_t.webp')), role + ' keeps the original card and thumb');
  assert(!fs.existsSync(path.join(imgDir, role + '_classic2.webp')) && !fs.existsSync(path.join(imgDir, role + '_classic2_t.webp')), role + ' has no 經典2 art');
}

assert(app.includes("{ id: 'classic', n: '經典', need: 0 },\n  { id: 'classic2', n: '經典2', need: 0 },"), '經典2 is free and sits next to 經典');
assert(app.includes('return `${role}_classic2`;'), 'roles with 經典2 art still resolve to {role}_classic2');
assert(app.includes("if ((SKIN_OMIT[role] || []).includes('classic2')) return role;"), 'a saved 經典2 on 牧師、搗蛋鬼、騙子 falls back to the original card');
assert(app.includes("if (role === 'servant' && skin === 'classic_male') return 'servant_male';"), '經典 · 男 still uses servant_male');
assert(!app.includes("classic2') return 'servant_male'") && !app.includes('servant_male_classic2'), 'servant 經典2 is not the old male classic');
assert(app.includes("const SKIN_ROLES = ROLE_ORDER.concat(['lancelot_good', 'lancelot_evil', 'sorcerer_good', 'sorcerer_evil', 'pastor', 'troublemaker', 'liar'])"), '角色皮膚 lists 蘭斯洛特, 術士, and the pastor board');
assert(app.includes("pastor: ['classic2']") && app.includes("troublemaker: ['classic2']") && app.includes("liar: ['classic2']"), '經典2 is omitted where that file does not exist');
assert(app.includes('SKIN_ROLES.map'), 'the skin picker walks SKIN_ROLES');
assert(app.includes("outfit: 1") && app.includes('OUTFIT_ROLES'), 'outfit skins stay gated by OUTFIT_ROLES');
assert(app.includes("if (role === 'servant' && (skin.id === 'classic' || skin.id === 'casual' || skin.id === 'festive')) return skin.n + ' · 女';"), 'only the original servant outfits gain · 女');
assert(/String\(r\)\.endsWith\('_classic2'\) \? 1/.test(app), 'new classic2 paths use a cache query');
assert(css.includes('.rc.sk-moon .art{filter:') && css.includes('.sp-img.sk-moon{filter:') && !css.includes('sk-classic2'), '月影 / 鎏金 / 血月 filters stay on classic and 經典2 adds no new filter');

const DATA = '/tmp/av-classic2-' + process.pid;
const PORT = 36300 + (process.pid % 500);
fs.mkdirSync(DATA, { recursive: true });
process.env.DATA_DIR = DATA;
process.env.DATABASE_URL = '';
delete require.cache[require.resolve('../db')];
const db = require('../db');

(async () => {
  await db.init();
  const user = await db.createGuest({ guestKey: 'classic2-guest-key-1', name: '經典二' });
  const token = await db.createSession(user.id);
  db.flush();
  const srv = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(PORT), DATA_DIR: DATA, DATABASE_URL: '', PURGE_TEST_DATA: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  try {
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error('server')), 8000);
      srv.stdout.on('data', d => { if (/on :/.test(String(d))) { clearTimeout(t); res(); } });
    });
    const skins = {
      merlin: 'classic2', assassin: 'classic2', servant: 'classic2',
      lancelot_good: 'classic2', lancelot_evil: 'classic2',
      sorcerer_good: 'classic2', sorcerer_evil: 'classic2',
      unfaithful: 'classic2', minion: 'classic2',
      _cardback: 'cardback',
    };
    const put = await fetch('http://127.0.0.1:' + PORT + '/api/me', {
      method: 'PUT',
      headers: { Authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ skins }),
    });
    const saved = await put.json();
    assert(put.ok && saved.user && saved.user.skins.merlin === 'classic2', 'saving 經典2 is not rejected');
    for (const role of ['merlin', 'assassin', 'servant', 'lancelot_good', 'lancelot_evil', 'sorcerer_good', 'sorcerer_evil', 'unfaithful', 'minion']) {
      assert(saved.user.skins[role] === 'classic2', role + ' classic2 persisted on save');
    }
    const got = await fetch('http://127.0.0.1:' + PORT + '/api/me', { headers: { Authorization: 'Bearer ' + token } });
    const again = await got.json();
    assert(got.ok && again.user.skins.servant === 'classic2' && again.user.skins.sorcerer_evil === 'classic2' && again.user.skins.lancelot_good === 'classic2', 'a saved 經典2 selection is still there on the next read');
    console.log('CLASSIC2 CHECKS PASSED');
  } finally {
    srv.kill('SIGKILL');
  }
})().catch(e => { console.error(e); process.exit(1); });
