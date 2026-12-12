// Sign in with Apple (App Store guideline 4.8 — required alongside Google).
// - Unconfigured (no APPLE_CLIENT_ID / APPLE_BUNDLE_ID): endpoint 503,
//   /api/config reports apple:false (no button), domain-association 404.
// - Identity tokens are RS256 JWTs verified against Apple's JWKS; here a
//   localhost mock JWKS (APPLE_JWKS_URL test seam) serves a test key, so
//   no real Apple traffic happens. Bad signature / wrong aud / wrong iss
//   / expired all answer a generic 401.
// - First sign-in creates a separate account (2500 + 100 starter, +2000
//   registration bonus once); repeat sign-in never re-pays. Bundle-id
//   audience (the future app shell) is accepted too.
// - An Apple account is never GM, even with the GM email, and deletes
//   through the same DELETE /api/account as every other account.
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const PORT = 3498;
const DATA = '/tmp/apple-auth-' + Date.now();
process.env.DATA_DIR = DATA;
process.env.DATABASE_URL = '';
process.env.PORT = String(PORT);
process.env.KEEPALIVE = '0';
process.env.PURGE_TEST_DATA = '0';
process.env.GM_EMAIL = '';
process.env.GM_USER_ID = '';
delete process.env.APPLE_CLIENT_ID;
delete process.env.APPLE_BUNDLE_ID;
delete process.env.APPLE_DOMAIN_ASSOCIATION;
delete process.env.APPLE_JWKS_URL;

const assert = (c, m) => { if (!c) throw new Error('ASSERT: ' + m); console.log('ok -', m); };
fs.mkdirSync(DATA, { recursive: true });
const db = require('../db');
require('../server');

function ready() {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not listen')), 8000);
    const ping = () => {
      const req = http.get('http://127.0.0.1:' + PORT + '/healthz', res => { res.resume(); clearTimeout(t); resolve(); });
      req.on('error', () => setTimeout(ping, 40));
    };
    ping();
  });
}
const call = (method, p, token, body) => fetch('http://127.0.0.1:' + PORT + p, {
  method,
  headers: { 'content-type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(async r => ({ status: r.status, body: await r.json().catch(() => ({})) }));
const get = (p, token) => call('GET', p, token);
const post = (p, token, body) => call('POST', p, token, body);

// ---- mock Apple JWKS + token signer ----
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'testkey1', alg: 'RS256', use: 'sig' };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function signToken(claims, key = privateKey, kid = 'testkey1') {
  const head = b64({ alg: 'RS256', kid, typ: 'JWT' });
  const body = b64({ iss: 'https://appleid.apple.com', aud: 'com.example.avalon.web', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 600, ...claims });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(head + '.' + body), key).toString('base64url');
  return head + '.' + body + '.' + sig;
}

(async () => {
  await ready();

  // ---------- unconfigured: everything stays off ----------
  let r = await post('/api/auth/apple', null, { identityToken: 'whatever' });
  assert(r.status === 503, 'unconfigured POST /api/auth/apple -> 503');
  r = await get('/api/config');
  assert(r.body.apple === false && r.body.appleClientId === null, '/api/config reports apple off when unconfigured');
  r = await fetch('http://127.0.0.1:' + PORT + '/.well-known/apple-developer-domain-association.txt');
  assert(r.status === 404, 'domain association 404 when unset');

  // ---------- configure against the mock JWKS ----------
  const jwksServer = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ keys: [jwk] })); });
  await new Promise(res => jwksServer.listen(0, '127.0.0.1', res));
  process.env.APPLE_JWKS_URL = 'http://127.0.0.1:' + jwksServer.address().port + '/auth/keys';
  process.env.APPLE_CLIENT_ID = 'com.example.avalon.web';
  process.env.APPLE_BUNDLE_ID = 'com.example.avalon';

  r = await get('/api/config');
  assert(r.body.apple === true && r.body.appleClientId === 'com.example.avalon.web', '/api/config exposes the Services ID once configured');

  // ---------- invalid tokens: generic 401, no detail ----------
  r = await post('/api/auth/apple', null, { identityToken: 'not-a-jwt' });
  assert(r.status === 401, 'garbage token -> 401');
  r = await post('/api/auth/apple', null, { identityToken: signToken({ sub: 's1', aud: 'com.other.app' }) });
  assert(r.status === 401, 'wrong aud -> 401');
  r = await post('/api/auth/apple', null, { identityToken: signToken({ sub: 's1', iss: 'https://evil.example.com' }) });
  assert(r.status === 401, 'wrong iss -> 401');
  r = await post('/api/auth/apple', null, { identityToken: signToken({ sub: 's1', exp: Math.floor(Date.now() / 1000) - 3600 }) });
  assert(r.status === 401, 'expired token -> 401');
  const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  r = await post('/api/auth/apple', null, { identityToken: signToken({ sub: 's1' }, other.privateKey) });
  assert(r.status === 401, 'token signed by another key -> 401');
  r = await post('/api/auth/apple', null, { identityToken: signToken({ sub: 's1' }, privateKey, 'unknownkid') });
  assert(r.status === 401, 'unknown kid -> 401');

  // ---------- first sign-in creates the account with starter + bonus ----------
  const tok1 = signToken({ sub: 'apple-sub-1', email: 'relay123@privaterelay.appleid.com' });
  r = await post('/api/auth/apple', null, { identityToken: tok1, name: '蘋果仔', email: 'relay123@privaterelay.appleid.com' });
  assert(r.status === 200 && r.body.token, 'valid Apple token signs in');
  assert(r.body.user.apple === true && r.body.user.guest === false, 'Apple user is a signed-in account, not a guest');
  assert(r.body.user.gm === false, 'Apple user is not GM');
  assert(r.body.user.name === '蘋果仔', 'first-auth name is stored');
  assert(r.body.user.email === 'relay123@privaterelay.appleid.com', 'private-relay email is stored');
  const appleId = r.body.user.id, appleTok = r.body.token;
  let econ = await db.getEconomy(appleId);
  assert(econ.coins === 4500 && econ.diamonds === 100 && econ.regBonus === true, 'new Apple account: 2500 starter + 2000 bonus, 100 diamonds');

  // ---------- repeat sign-in: same account, no second bonus ----------
  r = await post('/api/auth/apple', null, { identityToken: signToken({ sub: 'apple-sub-1', email: 'relay123@privaterelay.appleid.com' }) });
  assert(r.status === 200 && r.body.user.id === appleId, 'same sub returns the same account');
  econ = await db.getEconomy(appleId);
  assert(econ.coins === 4500, 'repeat sign-in does not re-pay the bonus');
  r = await get('/api/me', appleTok);
  assert(r.status === 200 && r.body.user.apple === true, 'session token works on /api/me');

  // ---------- bundle-id audience (future native app shell) ----------
  r = await post('/api/auth/apple', null, { identityToken: signToken({ sub: 'apple-sub-2', aud: 'com.example.avalon', email: 'app@example.com' }), name: 'App仔' });
  assert(r.status === 200 && r.body.user.apple === true, 'bundle-id audience accepted');

  // ---------- GM is never granted via Apple, even with the GM email ----------
  r = await post('/api/auth/apple', null, { identityToken: signToken({ sub: 'apple-sub-3', email: 'dickkai2209@gmail.com' }), name: '冒充GM' });
  assert(r.status === 200 && r.body.user.gm === false, 'Apple sign-in with the GM email is not GM');
  const gmRow = await db.getUserByApple('apple-sub-3');
  assert(!db.isGM(gmRow), 'db.isGM false for the Apple row');
  process.env.GM_EMAIL = 'dickkai2209@gmail.com';
  assert(!db.isGM(await db.getUserByApple('apple-sub-3')), 'still not GM with GM_EMAIL explicitly set');
  process.env.GM_EMAIL = '';

  // ---------- form_post callback fallback ----------
  const form = new URLSearchParams({
    id_token: signToken({ sub: 'apple-sub-4', email: 'cb@example.com' }),
    user: JSON.stringify({ name: { firstName: '回調', lastName: '仔' }, email: 'cb@example.com' }),
  });
  r = await fetch('http://127.0.0.1:' + PORT + '/auth/apple/callback', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form, redirect: 'manual' });
  const loc = r.headers.get('location') || '';
  assert(r.status === 302 && loc.startsWith('/#aauth='), 'callback redirects with a session token');
  r = await get('/api/me', loc.slice('/#aauth='.length));
  assert(r.status === 200 && r.body.user.apple === true && r.body.user.name === '回調 仔', 'callback account carries the first-auth name');

  // ---------- domain association file ----------
  process.env.APPLE_DOMAIN_ASSOCIATION = 'test-association-content';
  r = await fetch('http://127.0.0.1:' + PORT + '/.well-known/apple-developer-domain-association.txt');
  assert(r.status === 200 && (await r.text()) === 'test-association-content', 'domain association served from env');
  delete process.env.APPLE_DOMAIN_ASSOCIATION;

  // ---------- deletion works, then the same sub starts fresh ----------
  r = await call('DELETE', '/api/account', appleTok);
  assert(r.status === 200, 'Apple account deletes via DELETE /api/account');
  r = await get('/api/me', appleTok);
  assert(r.status === 401, 'deleted Apple session is dead');
  assert((await db.getUserByApple('apple-sub-1')) === null, 'Apple row is gone after deletion');
  r = await post('/api/auth/apple', null, { identityToken: signToken({ sub: 'apple-sub-1', email: 'relay123@privaterelay.appleid.com' }), name: '蘋果仔' });
  assert(r.status === 200 && r.body.user.id !== appleId, 'same sub after deletion creates a fresh account');
  econ = await db.getEconomy(r.body.user.id);
  assert(econ.coins === 4500 && econ.diamonds === 100, 'fresh account gets starter + bonus again');

  // ---------- source assertions ----------
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const serverSrc = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const privacySrc = fs.readFileSync(path.join(__dirname, '..', 'public', 'privacy.html'), 'utf8');
  assert(indexSrc.includes('app.js?v=146'), 'index pins app.js v146');
  assert(appSrc.includes('id="appleid-signin"'), 'login dialog has the Apple SDK button mount');
  assert(appSrc.includes('appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js'), 'official Apple JS SDK is used');
  assert(appSrc.includes('AppleIDSignInOnSuccess'), 'Apple sign-in success is handled');
  assert(appSrc.includes("api('/api/auth/apple'"), 'identity token posts to /api/auth/apple');
  assert(appSrc.includes('account.apple'), 'signed/guest checks know Apple accounts');
  assert(serverSrc.includes("app.post('/api/auth/apple'"), 'server has POST /api/auth/apple');
  assert(serverSrc.includes('/.well-known/apple-developer-domain-association.txt'), 'server serves the domain association route');
  assert(privacySrc.includes('Sign in with Apple'), 'privacy page covers Sign in with Apple');

  jwksServer.close();
  console.log('apple-auth tests passed');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
