import type Database from 'better-sqlite3';
import crypto from 'node:crypto';
import { enrollUserInDefaultWorkspace } from './db';
import { mapUserRow } from './queries';
import {
  generateNumericOtp,
  hashOtpCode,
  hashSessionToken,
  signAuthToken,
  signRefreshToken,
  verifyOtpHash,
} from './security';
import {
  ALLOWED_COMPANY_DOMAIN,
  isCompanyEmailAllowed,
  maskIdentifier,
  parseAuthIdentifier,
} from '../src/utils/chatLogic';
import type { MemberUser, OtpChannel, UserRole } from '../src/types/chat';

export const UNAUTHORIZED_MEMBER_ERROR =
  'Access restricted to authorized MyBAZAARIO team members. Please contact your admin.';
export const OTP_TTL_MS = 5 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_SEC = 30;
export const ACCESS_TOKEN_TTL_SEC = 60 * 60; // 1 hour
export const REFRESH_TOKEN_TTL_SEC = 60 * 60 * 24 * 14; // 14 days

const VALID_ROLES: UserRole[] = [
  'Admin',
  'Developer',
  'Operations',
  'Merchant Ops',
  'Support',
  'Leadership',
];

interface AuthorizedMatch {
  source: 'authorized_members' | 'users' | 'invite_code';
  email: string;
  phone: string | null;
  name: string;
  role: UserRole;
  department: string;
  inviteCode?: string;
}

export function hasClaimedAdminAccount(db: Database.Database): boolean {
  const row = db
    .prepare(
      "SELECT 1 FROM users WHERE role = 'Admin' AND account_status = 'active' AND (password_hash IS NOT NULL OR onboarding_completed = 1) LIMIT 1",
    )
    .get();
  return Boolean(row);
}

function checkInviteCodeMatch(
  db: Database.Database,
  inviteCode: string | undefined,
): { department: string; role: UserRole; code?: string } | null {
  if (!inviteCode || !inviteCode.trim()) return null;
  const cleanCode = inviteCode.trim();
  const envInvite = process.env.MYBAZAARIO_INVITE_CODE?.trim();
  if (envInvite && envInvite.length === cleanCode.length) {
    const match = crypto.timingSafeEqual(Buffer.from(envInvite), Buffer.from(cleanCode));
    if (match) {
      return { department: 'Tech / Development', role: 'Developer' };
    }
  }

  const row = db
    .prepare('SELECT * FROM invite_codes WHERE code = ?')
    .get(cleanCode) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (Number(row.uses_count) >= Number(row.max_uses)) return null;
  if (row.expires_at && new Date(String(row.expires_at)).getTime() < Date.now()) {
    return null;
  }
  const role: UserRole =
    VALID_ROLES.includes(row.role as UserRole) && row.role !== 'Admin'
      ? (row.role as UserRole)
      : 'Developer';
  return {
    department: String(row.department || 'Tech / Development'),
    role,
    code: cleanCode,
  };
}

export function checkWhitelistEligibility(
  db: Database.Database,
  channel: OtpChannel,
  normalized: string,
  inviteCode?: string,
): AuthorizedMatch | null {
  const authRow = (
    channel === 'email'
      ? db
          .prepare(
            "SELECT * FROM authorized_members WHERE email = ? AND status = 'active' LIMIT 1",
          )
          .get(normalized)
      : db
          .prepare(
            "SELECT * FROM authorized_members WHERE phone = ? AND status = 'active' LIMIT 1",
          )
          .get(normalized)
  ) as Record<string, unknown> | undefined;

  if (authRow) {
    const fallbackEmail =
      authRow.email
        ? String(authRow.email)
        : `member.${normalized.replace(/\D/g, '').slice(-8)}@${ALLOWED_COMPANY_DOMAIN}`;
    return {
      source: 'authorized_members',
      email: fallbackEmail,
      phone: authRow.phone ? String(authRow.phone) : channel === 'phone' ? normalized : null,
      name: String(authRow.name || '').trim(),
      role: VALID_ROLES.includes(authRow.role as UserRole)
        ? (authRow.role as UserRole)
        : 'Developer',
      department: String(authRow.department || 'Tech / Development'),
    };
  }

  const userRow = (
    channel === 'email'
      ? db.prepare('SELECT * FROM users WHERE email = ? LIMIT 1').get(normalized)
      : db.prepare('SELECT * FROM users WHERE phone = ? LIMIT 1').get(normalized)
  ) as Record<string, unknown> | undefined;

  if (userRow) {
    if (String(userRow.account_status) === 'suspended') {
      return null;
    }
    if (String(userRow.account_status) === 'active') {
      return {
        source: 'users',
        email: String(userRow.email),
        phone: userRow.phone ? String(userRow.phone) : null,
        name: String(userRow.name),
        role: userRow.role as UserRole,
        department: String(userRow.department),
      };
    }
  }

  if (channel === 'email' && isCompanyEmailAllowed(normalized)) {
    const invite = checkInviteCodeMatch(db, inviteCode);
    if (invite) {
      return {
        source: 'invite_code',
        email: normalized,
        phone: null,
        name: normalized.split('@')[0].replace(/[._-]+/g, ' '),
        role: invite.role,
        department: invite.department,
        inviteCode: invite.code,
      };
    }
  }

  return null;
}

export type RequestOtpResult =
  | {
      ok: true;
      otpCode: string;
      channel: OtpChannel;
      normalizedIdentifier: string;
      maskedIdentifier: string;
      expiresInSec: number;
      retryAfterSec: number;
    }
  | {
      ok: false;
      status: number;
      error: string;
      retryAfterSec?: number;
    };

export function requestOtpForMember(
  db: Database.Database,
  secret: string,
  params: {
    rawIdentifier: string;
    mode?: 'auto' | 'email' | 'phone';
    countryCode?: string;
    inviteCode?: string;
    nowMs?: number;
  },
): RequestOtpResult {
  const nowMs = params.nowMs ?? Date.now();
  const parsed = parseAuthIdentifier(params.rawIdentifier, {
    mode: params.mode,
    countryCode: params.countryCode,
  });

  if (!parsed) {
    return {
      ok: false,
      status: 400,
      error:
        params.mode === 'email'
          ? 'Enter a valid email address.'
          : params.mode === 'phone'
            ? 'Enter a valid mobile number (e.g. +91 9820100001).'
            : 'Enter a valid mobile number (+91) or company email address.',
    };
  }

  const eligible = checkWhitelistEligibility(
    db,
    parsed.channel,
    parsed.normalized,
    params.inviteCode,
  );
  if (!eligible) {
    return {
      ok: false,
      status: 403,
      error: UNAUTHORIZED_MEMBER_ERROR,
    };
  }

  // Enforce resend cooldown
  const latest = db
    .prepare(
      `SELECT created_at FROM otp_verifications
       WHERE identifier = ? AND channel = ? AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(parsed.normalized, parsed.channel) as { created_at: string } | undefined;

  if (latest) {
    const elapsedSec = Math.floor(
      (nowMs - new Date(latest.created_at).getTime()) / 1000,
    );
    if (elapsedSec < OTP_RESEND_COOLDOWN_SEC) {
      const waitSec = Math.max(1, OTP_RESEND_COOLDOWN_SEC - elapsedSec);
      return {
        ok: false,
        status: 429,
        error: `Please wait ${waitSec}s before requesting another OTP.`,
        retryAfterSec: waitSec,
      };
    }
  }

  const otpCode = generateNumericOtp();
  const otpHash = hashOtpCode(otpCode, parsed.normalized, secret);
  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso = new Date(nowMs + OTP_TTL_MS).toISOString();

  db.transaction(() => {
    db.prepare(
      `UPDATE otp_verifications SET consumed_at = ?
       WHERE identifier = ? AND channel = ? AND consumed_at IS NULL`,
    ).run(nowIso, parsed.normalized, parsed.channel);

    db.prepare(
      `INSERT INTO otp_verifications (id, identifier, channel, otp_hash, attempts, max_attempts, expires_at, consumed_at, created_at)
       VALUES (?, ?, ?, ?, 0, ?, ?, NULL, ?)`,
    ).run(
      `otp-${crypto.randomUUID().slice(0, 12)}`,
      parsed.normalized,
      parsed.channel,
      otpHash,
      OTP_MAX_ATTEMPTS,
      expiresAtIso,
      nowIso,
    );
  })();

  return {
    ok: true,
    otpCode,
    channel: parsed.channel,
    normalizedIdentifier: parsed.normalized,
    maskedIdentifier: maskIdentifier(parsed.channel, parsed.normalized),
    expiresInSec: Math.round(OTP_TTL_MS / 1000),
    retryAfterSec: OTP_RESEND_COOLDOWN_SEC,
  };
}

export type VerifyOtpResult =
  | {
      ok: true;
      user: MemberUser;
      accessToken: string;
      refreshToken: string;
      needsOnboarding: boolean;
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

export function issueSessionTokensForUser(
  db: Database.Database,
  secret: string,
  user: MemberUser,
  nowMs: number = Date.now(),
): { accessToken: string; refreshToken: string } {
  const accessToken = signAuthToken(
    user.id,
    user.role,
    secret,
    ACCESS_TOKEN_TTL_SEC,
  );
  const refreshToken = signRefreshToken(
    user.id,
    user.role,
    secret,
    REFRESH_TOKEN_TTL_SEC,
  );
  const tokenHash = hashSessionToken(refreshToken, secret);
  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + REFRESH_TOKEN_TTL_SEC * 1000).toISOString();

  db.prepare(
    `INSERT INTO refresh_tokens (token_hash, user_id, expires_at, revoked_at, created_at)
     VALUES (?, ?, ?, NULL, ?)`,
  ).run(tokenHash, user.id, expiresIso, nowIso);

  return { accessToken, refreshToken };
}

export function verifyOtpAndAuthenticate(
  db: Database.Database,
  secret: string,
  params: {
    rawIdentifier: string;
    otpCode: string;
    mode?: 'auto' | 'email' | 'phone';
    countryCode?: string;
    inviteCode?: string;
    nowMs?: number;
  },
): VerifyOtpResult {
  const nowMs = params.nowMs ?? Date.now();
  const parsed = parseAuthIdentifier(params.rawIdentifier, {
    mode: params.mode,
    countryCode: params.countryCode,
  });
  if (!parsed) {
    return {
      ok: false,
      status: 400,
      error: 'Enter a valid mobile number or email address.',
    };
  }

  const cleanOtp = params.otpCode.trim();
  if (!/^\d{6}$/.test(cleanOtp)) {
    return {
      ok: false,
      status: 400,
      error: 'Please enter the 6-digit numeric OTP code.',
    };
  }

  const otpRow = db
    .prepare(
      `SELECT * FROM otp_verifications
       WHERE identifier = ? AND channel = ? AND consumed_at IS NULL
       ORDER BY created_at DESC LIMIT 1`,
    )
    .get(parsed.normalized, parsed.channel) as Record<string, unknown> | undefined;

  if (!otpRow) {
    return {
      ok: false,
      status: 401,
      error: 'No active OTP found. Please request a new verification code.',
    };
  }

  const nowIso = new Date(nowMs).toISOString();
  if (new Date(String(otpRow.expires_at)).getTime() < nowMs) {
    db.prepare('UPDATE otp_verifications SET consumed_at = ? WHERE id = ?').run(
      nowIso,
      String(otpRow.id),
    );
    return {
      ok: false,
      status: 401,
      error: 'OTP expired after 5 minutes. Please request a new code.',
    };
  }

  const attempts = Number(otpRow.attempts);
  const maxAttempts = Number(otpRow.max_attempts);
  if (attempts >= maxAttempts) {
    return {
      ok: false,
      status: 429,
      error: 'Maximum verification attempts (5) reached. Please request a new OTP.',
    };
  }

  const isMatch = verifyOtpHash(
    cleanOtp,
    parsed.normalized,
    String(otpRow.otp_hash),
    secret,
  );

  if (!isMatch) {
    const nextAttempts = attempts + 1;
    const remaining = Math.max(0, maxAttempts - nextAttempts);
    if (remaining === 0) {
      db.prepare(
        'UPDATE otp_verifications SET attempts = ?, consumed_at = ? WHERE id = ?',
      ).run(nextAttempts, nowIso, String(otpRow.id));
      return {
        ok: false,
        status: 429,
        error: 'Too many incorrect attempts (5/5). Please request a new OTP.',
      };
    }
    db.prepare('UPDATE otp_verifications SET attempts = ? WHERE id = ?').run(
      nextAttempts,
      String(otpRow.id),
    );
    return {
      ok: false,
      status: 401,
      error: `Invalid OTP code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
    };
  }

  const eligible = checkWhitelistEligibility(
    db,
    parsed.channel,
    parsed.normalized,
    params.inviteCode,
  );
  if (!eligible) {
    return {
      ok: false,
      status: 403,
      error: UNAUTHORIZED_MEMBER_ERROR,
    };
  }

  let existingUserRow = (
    parsed.channel === 'email'
      ? db.prepare('SELECT * FROM users WHERE email = ? LIMIT 1').get(parsed.normalized)
      : db.prepare('SELECT * FROM users WHERE phone = ? LIMIT 1').get(parsed.normalized)
  ) as Record<string, unknown> | undefined;

  if (!existingUserRow && eligible.email) {
    existingUserRow = db
      .prepare('SELECT * FROM users WHERE email = ? LIMIT 1')
      .get(eligible.email) as Record<string, unknown> | undefined;
  }

  if (existingUserRow && String(existingUserRow.account_status) === 'suspended') {
    return {
      ok: false,
      status: 403,
      error: 'Your account has been suspended by an administrator.',
    };
  }

  let userId: string;

  db.transaction(() => {
    db.prepare('UPDATE otp_verifications SET consumed_at = ? WHERE id = ?').run(
      nowIso,
      String(otpRow.id),
    );

    if (existingUserRow) {
      userId = String(existingUserRow.id);
      const nextPhone =
        existingUserRow.phone || (parsed.channel === 'phone' ? parsed.normalized : eligible.phone);
      db.prepare(
        "UPDATE users SET account_status = 'active', presence = CASE WHEN presence = 'offline' THEN 'online' ELSE presence END, phone = COALESCE(phone, ?), last_seen_at = ? WHERE id = ?",
      ).run(nextPhone, nowIso, userId);
      enrollUserInDefaultWorkspace(db, userId);
    } else {
      userId = `user-${crypto.randomUUID().slice(0, 12)}`;
      const assignedRole: UserRole = !hasClaimedAdminAccount(db)
        ? 'Admin'
        : eligible.role;
      const fallbackName =
        eligible.name ||
        (parsed.channel === 'email'
          ? parsed.normalized.split('@')[0].replace(/[._-]+/g, ' ')
          : `Member ${parsed.normalized.slice(-4)}`);

      db.prepare(
        `INSERT INTO users (id, name, email, phone, password_hash, role, department, avatar_url, presence, custom_status, account_status, onboarding_completed, last_seen_at, created_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?, NULL, 'online', '', 'active', 0, ?, ?)`,
      ).run(
        userId,
        fallbackName,
        eligible.email,
        eligible.phone,
        assignedRole,
        eligible.department,
        nowIso,
        nowIso,
      );

      if (eligible.inviteCode) {
        db.prepare(
          'UPDATE invite_codes SET uses_count = uses_count + 1 WHERE code = ?',
        ).run(eligible.inviteCode);
      }

      enrollUserInDefaultWorkspace(db, userId);
    }
  })();

  const finalRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId!) as Record<
    string,
    unknown
  >;
  const user = mapUserRow(finalRow);
  const { accessToken, refreshToken } = issueSessionTokensForUser(
    db,
    secret,
    user,
    nowMs,
  );

  return {
    ok: true,
    user,
    accessToken,
    refreshToken,
    needsOnboarding: !user.onboardingCompleted,
  };
}

export function isLiveDeliveryConfiguredForChannel(channel: OtpChannel): boolean {
  if (channel === 'phone') {
    return Boolean(
      process.env.TWILIO_ACCOUNT_SID &&
        process.env.TWILIO_AUTH_TOKEN &&
        process.env.TWILIO_FROM_NUMBER,
    );
  }
  return Boolean(process.env.RESEND_API_KEY);
}

export async function deliverOtpNotification(params: {
  channel: OtpChannel;
  destination: string;
  otpCode: string;
  expiresInSec: number;
}): Promise<void> {
  const { channel, destination, otpCode, expiresInSec } = params;
  const expiresMin = Math.max(1, Math.round(expiresInSec / 60));

  const twilioSid = process.env.TWILIO_ACCOUNT_SID;
  const twilioToken = process.env.TWILIO_AUTH_TOKEN;
  const twilioFrom = process.env.TWILIO_FROM_NUMBER;

  if (channel === 'phone' && twilioSid && twilioToken && twilioFrom) {
    try {
      const auth = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
      const body = new URLSearchParams({
        To: destination,
        From: twilioFrom,
        Body: `MyBAZAARIO Connect verification code: ${otpCode}. Valid for ${expiresMin} minutes.`,
      });
      await fetch(`https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      });
    } catch (err) {
      console.error('[MyBAZAARIO OTP] SMS dispatch error:', err);
    }
  } else if (channel === 'email' && process.env.RESEND_API_KEY) {
    try {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env.OTP_FROM_EMAIL || 'MyBAZAARIO Connect <noreply@mybazaario.com>',
          to: [destination],
          subject: 'Your MyBAZAARIO Connect Verification Code',
          text: `Your 6-digit OTP code is ${otpCode}. It expires in ${expiresMin} minutes.`,
        }),
      });
    } catch (err) {
      console.error('[MyBAZAARIO OTP] Email dispatch error:', err);
    }
  }

  if (process.env.NODE_ENV !== 'production') {
    console.info(
      `[MyBAZAARIO OTP][${channel.toUpperCase()}] Destination: ${destination} | Code: ${otpCode} (expires in ${expiresMin}m)`,
    );
  }
}
