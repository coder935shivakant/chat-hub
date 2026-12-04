import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  SlidingWindowRateLimiter,
  generateNumericOtp,
  hashOtpCode,
  hashPassword,
  hashSessionToken,
  isTrustedCsrfRequest,
  parseCookies,
  resolveSafeUploadPath,
  signAuthToken,
  signRefreshToken,
  verifyAuthToken,
  verifyOtpHash,
  verifyPassword,
  verifyRefreshToken,
} from './security';

test('hashPassword and verifyPassword use salted scrypt and reject mismatches', () => {
  const hash1 = hashPassword('MyBazaario#2026');
  const hash2 = hashPassword('MyBazaario#2026');
  assert.notEqual(hash1, hash2);
  assert.equal(verifyPassword('MyBazaario#2026', hash1), true);
  assert.equal(verifyPassword('wrong-pass', hash1), false);
  assert.equal(verifyPassword('MyBazaario#2026', 'malformed'), false);
});

test('signAuthToken and verifyAuthToken validate HMAC signatures and expiry', () => {
  const secret = 'test-secret-key-32-bytes-minimum-ok';
  const token = signAuthToken('user-123', 'Admin', secret, 3600);
  const payload = verifyAuthToken(token, secret);
  assert.equal(payload?.sub, 'user-123');
  assert.equal(payload?.role, 'Admin');

  assert.equal(verifyAuthToken(`${token}tampered`, secret), null);
  assert.equal(verifyAuthToken(token, 'wrong-secret'), null);

  const expired = signAuthToken('user-123', 'Admin', secret, -10);
  assert.equal(verifyAuthToken(expired, secret), null);

  // Refresh tokens must not validate as access tokens and vice versa
  const refresh = signRefreshToken('user-123', 'Admin', secret, 3600);
  assert.equal(verifyAuthToken(refresh, secret, 'access'), null);
  const refreshPayload = verifyRefreshToken(refresh, secret);
  assert.equal(refreshPayload?.sub, 'user-123');
  assert.ok(refreshPayload?.jti);
  assert.notEqual(hashSessionToken(refresh, secret), refresh);
});

test('generateNumericOtp and HMAC verification enforce exact 6-digit match bound to identifier', () => {
  const secret = 'test-secret-key-32-bytes-minimum-ok';
  const otp = generateNumericOtp();
  assert.match(otp, /^\d{6}$/);

  const hash = hashOtpCode(otp, '+919820100001', secret);
  assert.equal(verifyOtpHash(otp, '+919820100001', hash, secret), true);
  assert.equal(verifyOtpHash(otp, '+919820100002', hash, secret), false);
  assert.equal(verifyOtpHash('000000' === otp ? '111111' : '000000', '+919820100001', hash, secret), false);
  assert.equal(verifyOtpHash('12ab', '+919820100001', hash, secret), false);
});

test('parseCookies and isTrustedCsrfRequest enforce safe cookie handling', () => {
  const cookies = parseCookies('mb_access_token=abc.def; mb_refresh_token=xyz%3D1');
  assert.equal(cookies.mb_access_token, 'abc.def');
  assert.equal(cookies.mb_refresh_token, 'xyz=1');

  assert.equal(isTrustedCsrfRequest({ method: 'GET' }), true);
  assert.equal(isTrustedCsrfRequest({ method: 'POST', requestedWith: 'MyBAZAARIO-Connect' }), true);
  assert.equal(
    isTrustedCsrfRequest({
      method: 'POST',
      origin: 'https://chat.mybazaario.com',
      host: 'chat.mybazaario.com',
    }),
    true,
  );
  assert.equal(
    isTrustedCsrfRequest({
      method: 'POST',
      origin: 'https://evil.example',
      host: 'chat.mybazaario.com',
    }),
    false,
  );
});

test('resolveSafeUploadPath blocks path traversal and keeps files confined', () => {
  const baseDir = path.resolve('/tmp/uploads-test');
  const valid = resolveSafeUploadPath(baseDir, 'abc-123.pdf');
  assert.equal(valid, path.resolve(baseDir, 'abc-123.pdf'));

  assert.equal(resolveSafeUploadPath(baseDir, '../etc/passwd'), null);
  assert.equal(resolveSafeUploadPath(baseDir, 'nested/file.txt'), null);
  assert.equal(resolveSafeUploadPath(baseDir, '..'), null);
  assert.equal(resolveSafeUploadPath(baseDir, 'file\0.png'), null);
});

test('SlidingWindowRateLimiter enforces request ceilings per window', () => {
  const limiter = new SlidingWindowRateLimiter(3, 10_000);
  assert.equal(limiter.check('ip1', 1000).allowed, true);
  assert.equal(limiter.check('ip1', 2000).allowed, true);
  assert.equal(limiter.check('ip1', 3000).allowed, true);
  const blocked = limiter.check('ip1', 4000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(blocked.retryAfterSec, 7);

  // After window slides past 1000ms + 10000ms
  assert.equal(limiter.check('ip1', 11_500).allowed, true);
});
