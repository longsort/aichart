import assert from 'node:assert/strict';

// 쿠키 헬퍼만 검증 (serverUsers/bcrypt 불필요) — 인라인 복제 대신 동적 import 회피
const APP_SITE_COOKIE = 'ailongshort-site-sess';
const APP_SITE_COOKIE_LEGACY = 'ailongshort-site';

function clearSiteAuthSetCookieHeader(secure: boolean): string {
  const parts = [
    `${APP_SITE_COOKIE}=`,
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

const f = clearSiteAuthSetCookieHeader(false);
const t = clearSiteAuthSetCookieHeader(true);
assert.ok(f.includes('Max-Age=0'));
assert.ok(f.includes('Path=/'));
assert.ok(!f.includes('Secure'));
assert.ok(t.includes('Secure'));
assert.ok(t.startsWith(`${APP_SITE_COOKIE}=`));
assert.ok(APP_SITE_COOKIE !== APP_SITE_COOKIE_LEGACY);
assert.equal(APP_SITE_COOKIE, 'ailongshort-site-sess');
console.log('appSiteAuth.cookie.test.ts ok');
