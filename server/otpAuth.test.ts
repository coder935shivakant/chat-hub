import test from 'node:test';
import assert from 'node:assert/strict';
import { createDatabase } from './db';
import {
  OTP_TTL_MS,
  UNAUTHORIZED_MEMBER_ERROR,
  isLiveDeliveryConfiguredForChannel,
  requestOtpForMember,
  verifyOtpAndAuthenticate,
} from './otpAuth';

const TEST_SECRET = 'mybazaario-test-secret-32-chars-minimum';

test('OTP request rejects non-whitelisted email and phone with exact company restriction message', () => {
  const db = createDatabase(':memory:');
  try {
    const emailRes = requestOtpForMember(db, TEST_SECRET, {
      rawIdentifier: 'outsider@gmail.com',
    });
    assert.equal(emailRes.ok, false);
    if (!emailRes.ok) {
      assert.equal(emailRes.status, 403);
      assert.equal(emailRes.error, UNAUTHORIZED_MEMBER_ERROR);
    }

    const phoneRes = requestOtpForMember(db, TEST_SECRET, {
      rawIdentifier: '9999988888',
      countryCode: '+91',
    });
    assert.equal(phoneRes.ok, false);
    if (!phoneRes.ok) {
      assert.equal(phoneRes.status, 403);
      assert.equal(phoneRes.error, UNAUTHORIZED_MEMBER_ERROR);
    }
  } finally {
    db.close();
  }
});

test('OTP flow supports +91 phone whitelist, first-time onboarding flag, 5-attempt lockout, and 5-minute expiry', () => {
  const db = createDatabase(':memory:');
  const t0 = 1_700_000_000_000;
  try {
    // Seeded pre-authorized new hire has not completed onboarding yet
    const sendRes = requestOtpForMember(db, TEST_SECRET, {
      rawIdentifier: '9820100006',
      countryCode: '+91',
      nowMs: t0,
    });
    assert.equal(sendRes.ok, true);
    if (!sendRes.ok) return;

    assert.equal(sendRes.channel, 'phone');
    assert.equal(sendRes.normalizedIdentifier, '+919820100006');
    assert.match(sendRes.otpCode, /^\d{6}$/);

    // Resend within cooldown is blocked
    const fastRetry = requestOtpForMember(db, TEST_SECRET, {
      rawIdentifier: '+919820100006',
      nowMs: t0 + 5_000,
    });
    assert.equal(fastRetry.ok, false);
    if (!fastRetry.ok) {
      assert.equal(fastRetry.status, 429);
    }

    // Wrong attempts decrement and lock out on 5th failure
    const wrongOtp = sendRes.otpCode === '000000' ? '111111' : '000000';
    for (let i = 1; i <= 4; i++) {
      const fail = verifyOtpAndAuthenticate(db, TEST_SECRET, {
        rawIdentifier: '9820100006',
        otpCode: wrongOtp,
        nowMs: t0 + 10_000,
      });
      assert.equal(fail.ok, false);
      if (!fail.ok) {
        assert.equal(fail.status, 401);
        assert.match(fail.error, new RegExp(`${5 - i} attempt`));
      }
    }

    const fifthFail = verifyOtpAndAuthenticate(db, TEST_SECRET, {
      rawIdentifier: '9820100006',
      otpCode: wrongOtp,
      nowMs: t0 + 12_000,
    });
    assert.equal(fifthFail.ok, false);
    if (!fifthFail.ok) {
      assert.equal(fifthFail.status, 429);
    }

    // Request fresh OTP after cooldown
    const resend = requestOtpForMember(db, TEST_SECRET, {
      rawIdentifier: '9820100006',
      nowMs: t0 + 35_000,
    });
    assert.equal(resend.ok, true);
    if (!resend.ok) return;

    // Verify expired OTP fails after 5 minutes
    const expired = verifyOtpAndAuthenticate(db, TEST_SECRET, {
      rawIdentifier: '9820100006',
      otpCode: resend.otpCode,
      nowMs: t0 + 35_000 + OTP_TTL_MS + 1000,
    });
    assert.equal(expired.ok, false);
    if (!expired.ok) {
      assert.equal(expired.status, 401);
      assert.match(expired.error, /expired/i);
    }

    // Request fresh OTP again and succeed
    const fresh = requestOtpForMember(db, TEST_SECRET, {
      rawIdentifier: 'ananya.singh@mybazaario.com',
      nowMs: t0 + 400_000,
    });
    assert.equal(fresh.ok, true);
    if (!fresh.ok) return;

    const ok = verifyOtpAndAuthenticate(db, TEST_SECRET, {
      rawIdentifier: 'ananya.singh@mybazaario.com',
      otpCode: fresh.otpCode,
      nowMs: t0 + 405_000,
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.needsOnboarding, true);
      assert.equal(ok.user.email, 'ananya.singh@mybazaario.com');
      assert.equal(ok.user.accountStatus, 'active');
      assert.ok(ok.accessToken.length > 20);
      assert.ok(ok.refreshToken.length > 20);
    }
  } finally {
    db.close();
  }
});

test('isLiveDeliveryConfiguredForChannel reflects Twilio and Resend env configuration', () => {
  const prevSid = process.env.TWILIO_ACCOUNT_SID;
  const prevToken = process.env.TWILIO_AUTH_TOKEN;
  const prevFrom = process.env.TWILIO_FROM_NUMBER;
  const prevResend = process.env.RESEND_API_KEY;
  try {
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_FROM_NUMBER;
    delete process.env.RESEND_API_KEY;
    assert.equal(isLiveDeliveryConfiguredForChannel('phone'), false);
    assert.equal(isLiveDeliveryConfiguredForChannel('email'), false);

    process.env.RESEND_API_KEY = 're_test_123';
    assert.equal(isLiveDeliveryConfiguredForChannel('email'), true);
  } finally {
    if (prevSid !== undefined) process.env.TWILIO_ACCOUNT_SID = prevSid;
    else delete process.env.TWILIO_ACCOUNT_SID;
    if (prevToken !== undefined) process.env.TWILIO_AUTH_TOKEN = prevToken;
    else delete process.env.TWILIO_AUTH_TOKEN;
    if (prevFrom !== undefined) process.env.TWILIO_FROM_NUMBER = prevFrom;
    else delete process.env.TWILIO_FROM_NUMBER;
    if (prevResend !== undefined) process.env.RESEND_API_KEY = prevResend;
    else delete process.env.RESEND_API_KEY;
  }
});
