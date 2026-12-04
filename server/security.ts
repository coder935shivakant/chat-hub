import crypto from 'node:crypto';
import path from 'node:path';

export interface AuthTokenPayload {
  sub: string;
  role: string;
  typ?: 'access' | 'refresh';
  jti?: string;
  exp: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(password, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

export function generateNumericOtp(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function hashOtpCode(
  otp: string,
  identifier: string,
  secret: string,
): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`otp:${identifier}:${otp}`)
    .digest('hex');
}

export function verifyOtpHash(
  otp: string,
  identifier: string,
  expectedHash: string,
  secret: string,
): boolean {
  if (!/^\d{6}$/.test(otp) || !expectedHash) return false;
  const candidate = hashOtpCode(otp, identifier, secret);
  try {
    const a = Buffer.from(candidate, 'hex');
    const b = Buffer.from(expectedHash, 'hex');
    if (a.length !== b.length || a.length === 0) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function hashSessionToken(token: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(`rt:${token}`).digest('hex');
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): string {
  const padded = input
    .replaceAll('-', '+')
    .replaceAll('_', '/')
    .padEnd(Math.ceil(input.length / 4) * 4, '=');
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function signAuthToken(
  userId: string,
  role: string,
  secret: string,
  ttlSeconds: number = 60 * 60,
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload: AuthTokenPayload = {
    sub: userId,
    role,
    typ: 'access',
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(data).digest(),
  );
  return `${data}.${sig}`;
}

export function verifyAuthToken(
  token: string,
  secret: string,
  expectedTyp: 'access' | 'refresh' = 'access',
): AuthTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const data = `${header}.${body}`;
  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(data).digest(),
  );
  try {
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;
    const parsed = JSON.parse(base64UrlDecode(body)) as AuthTokenPayload;
    if (
      !parsed ||
      typeof parsed.sub !== 'string' ||
      typeof parsed.role !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    const tokenTyp = parsed.typ ?? 'access';
    if (tokenTyp !== expectedTyp) {
      return null;
    }
    if (parsed.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function signRefreshToken(
  userId: string,
  role: string,
  secret: string,
  ttlSeconds: number = 60 * 60 * 24 * 14,
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload: AuthTokenPayload = {
    sub: userId,
    role,
    typ: 'refresh',
    jti: crypto.randomUUID(),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(data).digest(),
  );
  return `${data}.${sig}`;
}

export function verifyRefreshToken(
  token: string,
  secret: string,
): AuthTokenPayload | null {
  return verifyAuthToken(token, secret, 'refresh');
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

export function isTrustedCsrfRequest(params: {
  method: string;
  origin?: string;
  host?: string;
  forwardedHost?: string;
  requestedWith?: string;
}): boolean {
  const upperMethod = params.method.toUpperCase();
  if (upperMethod === 'GET' || upperMethod === 'HEAD' || upperMethod === 'OPTIONS') {
    return true;
  }
  if (params.requestedWith === 'MyBAZAARIO-Connect') {
    return true;
  }
  if (params.origin) {
    try {
      const originHost = new URL(params.origin).host;
      const candidateHosts = [params.forwardedHost, params.host]
        .filter((h): h is string => Boolean(h))
        .map((h) => h.split(',')[0].trim());
      if (candidateHosts.includes(originHost)) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

export function resolveSafeUploadPath(
  baseDir: string,
  storedName: string,
): string | null {
  if (!storedName || storedName.includes('\0')) return null;
  const normalizedBase = path.resolve(baseDir);
  const safeFileName = path.basename(storedName);
  if (safeFileName !== storedName || safeFileName === '.' || safeFileName === '..') {
    return null;
  }
  const resolved = path.resolve(normalizedBase, safeFileName);
  if (!resolved.startsWith(normalizedBase + path.sep)) {
    return null;
  }
  return resolved;
}

export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(maxRequests: number, windowMs: number) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string, nowMs: number = Date.now()): {
    allowed: boolean;
    remaining: number;
    retryAfterSec: number;
  } {
    const cutoff = nowMs - this.windowMs;
    const timestamps = (this.buckets.get(key) ?? []).filter((t) => t > cutoff);

    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.buckets.set(key, timestamps);
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    timestamps.push(nowMs);
    this.buckets.set(key, timestamps);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
      retryAfterSec: 0,
    };
  }
}
