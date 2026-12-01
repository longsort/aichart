import assert from 'node:assert/strict';
import {
  normalizeOtpCode,
  hashOtpCode,
  createOtpChallenge,
  verifyOtpChallenge,
  rotateOtpChallenge,
  generateOtpCode,
  canSendOtp,
  recordOtpSend,
  clearOtpSendLog,
} from '@/lib/auth/login-otp-store';

assert.equal(normalizeOtpCode(' 123 456 '), '123456');
assert.equal(normalizeOtpCode('12-34-56'), '123456');
assert.equal(normalizeOtpCode('１２３４５６'), '123456');
assert.equal(hashOtpCode('393345'), hashOtpCode(' 393345\n'));

const suffix = String(Date.now()).slice(-6);
const ip = `203.0.113.${(Date.now() % 200) + 1}`;

const code = generateOtpCode();
const ch = createOtpChallenge({
  user: `otp-test-${suffix}`,
  role: 'inventory',
  ip,
  code,
});

// IP changed but code ok → still pass (soft IP)
const v1 = verifyOtpChallenge(ch.id, ` ${code} `, '198.51.100.10');
assert.equal(v1.ok, true, 'soft IP + trim should pass');

const code2 = generateOtpCode();
const ch2 = createOtpChallenge({
  user: `otp-test-r-${suffix}`,
  role: 'inventory',
  ip,
  code: code2,
});
const rotated = rotateOtpChallenge(ch2.id, ip);
assert.equal(rotated.ok, true);
if (rotated.ok !== true) throw new Error('rotate failed');
const bad = verifyOtpChallenge(ch2.id, code2, ip);
assert.equal(bad.ok, false, 'old code after rotate must fail');
const good = verifyOtpChallenge(ch2.id, rotated.code, ip);
assert.equal(good.ok, true, 'rotated code must pass');

const user = `otp-test-inv-${suffix}`;
const a = createOtpChallenge({ user, role: 'inventory', ip, code: '111111' });
const b = createOtpChallenge({ user, role: 'inventory', ip, code: '222222' });
const oldFail = verifyOtpChallenge(a.id, '111111', ip);
assert.equal(oldFail.ok, false, 'older challenge invalidated');
const newOk = verifyOtpChallenge(b.id, '222222', ip);
assert.equal(newOk.ok, true, 'latest challenge ok');

const tip = '198.51.100.99';
clearOtpSendLog(tip);
assert.equal(canSendOtp(tip).ok, true);
recordOtpSend(tip);
const blocked = canSendOtp(tip);
assert.equal(blocked.ok, false);
if (blocked.ok === false) {
  assert.ok((blocked.retryAfterSec || 0) > 0 && (blocked.retryAfterSec || 0) <= 45);
}
clearOtpSendLog(tip);
assert.equal(canSendOtp(tip).ok, true);

console.log('login-otp-store.test.ts ok');
