import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import { Server as SocketIOServer } from 'socket.io';
import { createServer as createViteServer } from 'vite';
import { createDatabase, enrollUserInDefaultWorkspace } from './server/db';
import {
  getConversationMemberIds,
  getMessagesAroundId,
  getMessagesCursorPage,
  getUserConversations,
  hydrateMessageById,
  hydrateMessageRows,
  isConversationMember,
  mapUserRow,
  searchWorkspace,
} from './server/queries';
import {
  createFilterPreset,
  createSavedContact,
  deleteFilterPreset,
  deleteSavedContact,
  listFilterPresets,
  queryFilteredContacts,
  queryFilteredConversations,
  queryFilteredMessages,
  saveMessageForUser,
  unsaveMessageForUser,
  updateSavedContact,
} from './server/filterStore';
import {
  ACCESS_TOKEN_TTL_SEC,
  REFRESH_TOKEN_TTL_SEC,
  deliverOtpNotification,
  hasClaimedAdminAccount,
  isLiveDeliveryConfiguredForChannel,
  issueSessionTokensForUser,
  requestOtpForMember,
  verifyOtpAndAuthenticate,
} from './server/otpAuth';
import {
  SlidingWindowRateLimiter,
  hashPassword,
  hashSessionToken,
  isTrustedCsrfRequest,
  parseCookies,
  resolveSafeUploadPath,
  signAuthToken,
  verifyAuthToken,
  verifyPassword,
  verifyRefreshToken,
} from './server/security';
import {
  ALLOWED_COMPANY_DOMAIN,
  extractMentions,
  extractSafeUrls,
  isCompanyEmailAllowed,
  normalizeEmail,
  normalizePhoneNumber,
  sanitizeVoiceDurationSec,
} from './src/utils/chatLogic';
import type { MemberUser, PresenceStatus, UserRole } from './src/types/chat';

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const ACCESS_TOKEN_COOKIE = 'mb_access_token';
const REFRESH_TOKEN_COOKIE = 'mb_refresh_token';

const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const db = createDatabase();

const authRateLimiter = new SlidingWindowRateLimiter(25, 60_000);
const apiWriteRateLimiter = new SlidingWindowRateLimiter(90, 60_000);

const VALID_ROLES: UserRole[] = [
  'Admin',
  'Developer',
  'Operations',
  'Merchant Ops',
  'Support',
  'Leadership',
];

const ALLOWED_UPLOAD_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/csv',
  'text/markdown',
  'application/json',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/m4a',
  'audio/x-m4a',
  'audio/opus',
  'audio/flac',
]);

interface AuthedRequest extends Request {
  user?: MemberUser;
  authAccessToken?: string;
}

function getCookieOptions(maxAgeMs: number): express.CookieOptions {
  return {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    path: '/',
    maxAge: maxAgeMs,
    partitioned: true,
  } as express.CookieOptions;
}

function setSessionCookies(
  res: Response,
  accessToken: string,
  refreshToken: string,
): void {
  res.cookie(
    ACCESS_TOKEN_COOKIE,
    accessToken,
    getCookieOptions(ACCESS_TOKEN_TTL_SEC * 1000),
  );
  res.cookie(
    REFRESH_TOKEN_COOKIE,
    refreshToken,
    getCookieOptions(REFRESH_TOKEN_TTL_SEC * 1000),
  );
}

function clearSessionCookies(res: Response): void {
  res.clearCookie(ACCESS_TOKEN_COOKIE, getCookieOptions(0));
  res.clearCookie(REFRESH_TOKEN_COOKIE, getCookieOptions(0));
}

function getBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

function resolveUserFromRefreshToken(
  refreshToken: string,
): MemberUser | null {
  const refreshPayload = verifyRefreshToken(refreshToken, SESSION_SECRET);
  if (!refreshPayload) return null;

  const tokenHash = hashSessionToken(refreshToken, SESSION_SECRET);
  const tokenRow = db
    .prepare(
      'SELECT user_id, expires_at, revoked_at FROM refresh_tokens WHERE token_hash = ? LIMIT 1',
    )
    .get(tokenHash) as
    | { user_id: string; expires_at: string; revoked_at: string | null }
    | undefined;

  if (
    !tokenRow ||
    tokenRow.revoked_at ||
    new Date(tokenRow.expires_at).getTime() < Date.now()
  ) {
    return null;
  }

  const userRow = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(tokenRow.user_id) as Record<string, unknown> | undefined;
  if (!userRow) return null;
  return mapUserRow(userRow);
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const bearer = getBearerToken(req);
  if (bearer) {
    const payload = verifyAuthToken(bearer, SESSION_SECRET, 'access');
    if (payload) {
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub) as
        | Record<string, unknown>
        | undefined;
      if (!row) {
        res.status(401).json({ error: 'Account not found.' });
        return;
      }
      const user = mapUserRow(row);
      if (user.accountStatus !== 'active') {
        res.status(403).json({
          error:
            user.accountStatus === 'pending'
              ? 'Your MyBAZAARIO account is awaiting Admin approval.'
              : 'Your account has been suspended.',
        });
        return;
      }
      req.user = user;
      req.authAccessToken = bearer;
      next();
      return;
    }
  }

  const cookies = parseCookies(req.headers.cookie);
  const accessCookie = cookies[ACCESS_TOKEN_COOKIE];
  const refreshCookie = cookies[REFRESH_TOKEN_COOKIE];
  const usingCookies = Boolean(accessCookie || refreshCookie);

  if (usingCookies) {
    if (
      !isTrustedCsrfRequest({
        method: req.method,
        origin: req.headers.origin,
        host: req.headers.host,
        forwardedHost:
          typeof req.headers['x-forwarded-host'] === 'string'
            ? req.headers['x-forwarded-host']
            : undefined,
        requestedWith:
          typeof req.headers['x-requested-with'] === 'string'
            ? req.headers['x-requested-with']
            : undefined,
      })
    ) {
      res.status(403).json({ error: 'Cross-site state change blocked.' });
      return;
    }
  }

  if (accessCookie) {
    const payload = verifyAuthToken(accessCookie, SESSION_SECRET, 'access');
    if (payload) {
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub) as
        | Record<string, unknown>
        | undefined;
      if (row) {
        const user = mapUserRow(row);
        if (user.accountStatus !== 'active') {
          res.status(403).json({
            error:
              user.accountStatus === 'pending'
                ? 'Your MyBAZAARIO account is awaiting Admin approval.'
                : 'Your account has been suspended.',
          });
          return;
        }
        req.user = user;
        req.authAccessToken = accessCookie;
        next();
        return;
      }
    }
  }

  if (refreshCookie) {
    const user = resolveUserFromRefreshToken(refreshCookie);
    if (user) {
      if (user.accountStatus !== 'active') {
        res.status(403).json({
          error:
            user.accountStatus === 'pending'
              ? 'Your MyBAZAARIO account is awaiting Admin approval.'
              : 'Your account has been suspended.',
        });
        return;
      }
      const rotatedAccess = signAuthToken(
        user.id,
        user.role,
        SESSION_SECRET,
        ACCESS_TOKEN_TTL_SEC,
      );
      res.cookie(
        ACCESS_TOKEN_COOKIE,
        rotatedAccess,
        getCookieOptions(ACCESS_TOKEN_TTL_SEC * 1000),
      );
      req.user = user;
      req.authAccessToken = rotatedAccess;
      next();
      return;
    }
  }

  res.status(401).json({ error: 'Authentication required.' });
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'Admin') {
    res.status(403).json({ error: 'Admin privileges required.' });
    return;
  }
  next();
}

function rateLimitAuth(req: Request, res: Response, next: NextFunction): void {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const result = authRateLimiter.check(ip);
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    res.status(429).json({
      error: `Too many authentication attempts. Try again in ${result.retryAfterSec}s.`,
    });
    return;
  }
  next();
}

function rateLimitWrite(req: AuthedRequest, res: Response, next: NextFunction): void {
  const key = req.user?.id || req.ip || 'unknown';
  const result = apiWriteRateLimiter.check(key);
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
    res.status(429).json({
      error: `Rate limit exceeded. Try again in ${result.retryAfterSec}s.`,
    });
    return;
  }
  next();
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '').slice(0, 12);
    cb(null, `${crypto.randomUUID()}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const baseMime = file.mimetype.split(';')[0].trim().toLowerCase();
    if (ALLOWED_UPLOAD_MIMES.has(baseMime)) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type. Allowed: images, PDF, Office docs, CSV, JSON, and audio notes.'));
    }
  },
});

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        callback(null, true);
      },
      credentials: true,
    },
  });

  // Track active sockets per user so multi-tab sessions don't falsely mark user offline
  const userSockets = new Map<string, Set<string>>();

  function broadcastToConversationMembers(
    conversationId: string,
    event: string,
    payload: unknown,
  ): void {
    const memberIds = getConversationMemberIds(db, conversationId);
    for (const memberId of memberIds) {
      io.to(`user:${memberId}`).emit(event, payload);
    }
  }

  // Socket.io Authentication Middleware (Bearer token or HTTP-only session cookie)
  io.use((socket, next) => {
    const cookies = parseCookies(socket.handshake.headers.cookie);
    const authToken =
      typeof socket.handshake.auth?.token === 'string' && socket.handshake.auth.token
        ? socket.handshake.auth.token
        : cookies[ACCESS_TOKEN_COOKIE] || null;

    let user: MemberUser | null = null;
    if (authToken) {
      const payload = verifyAuthToken(authToken, SESSION_SECRET, 'access');
      if (payload) {
        const row = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub) as
          | Record<string, unknown>
          | undefined;
        if (row) user = mapUserRow(row);
      }
    }
    if (!user && cookies[REFRESH_TOKEN_COOKIE]) {
      user = resolveUserFromRefreshToken(cookies[REFRESH_TOKEN_COOKIE]);
    }
    if (!user) {
      return next(new Error('Authentication token required'));
    }
    if (user.accountStatus !== 'active') {
      return next(new Error('Unauthorized MyBAZAARIO member'));
    }
    socket.data.userId = user.id;
    socket.data.userName = user.name;
    next();
  });

  io.on('connection', (socket) => {
    const userId = String(socket.data.userId);
    socket.join(`user:${userId}`);

    const convRows = db
      .prepare('SELECT conversation_id FROM conversation_members WHERE user_id = ?')
      .all(userId) as Array<{ conversation_id: string }>;
    for (const c of convRows) {
      socket.join(`conv:${c.conversation_id}`);
    }

    const activeSet = userSockets.get(userId) ?? new Set<string>();
    const wasEmpty = activeSet.size === 0;
    activeSet.add(socket.id);
    userSockets.set(userId, activeSet);

    if (wasEmpty) {
      const now = new Date().toISOString();
      db.prepare(
        "UPDATE users SET presence = CASE WHEN presence = 'offline' THEN 'online' ELSE presence END, last_seen_at = ? WHERE id = ?",
      ).run(now, userId);
      const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<
        string,
        unknown
      >;
      io.emit('presence:updated', mapUserRow(updated));
    }

    socket.on('conversation:join', (conversationId: unknown) => {
      if (typeof conversationId !== 'string') return;
      if (isConversationMember(db, conversationId, userId)) {
        socket.join(`conv:${conversationId}`);
      }
    });

    socket.on('typing:start', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return;
      const conversationId = (payload as { conversationId?: unknown }).conversationId;
      if (typeof conversationId !== 'string') return;
      if (!isConversationMember(db, conversationId, userId)) return;
      socket.to(`conv:${conversationId}`).emit('typing:update', {
        conversationId,
        userId,
        userName: socket.data.userName,
        isTyping: true,
      });
    });

    socket.on('typing:stop', (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return;
      const conversationId = (payload as { conversationId?: unknown }).conversationId;
      if (typeof conversationId !== 'string') return;
      if (!isConversationMember(db, conversationId, userId)) return;
      socket.to(`conv:${conversationId}`).emit('typing:update', {
        conversationId,
        userId,
        userName: socket.data.userName,
        isTyping: false,
      });
    });

    socket.on('disconnect', () => {
      const set = userSockets.get(userId);
      if (set) {
        set.delete(socket.id);
        if (set.size === 0) {
          userSockets.delete(userId);
          const now = new Date().toISOString();
          db.prepare(
            "UPDATE users SET presence = 'offline', last_seen_at = ? WHERE id = ?",
          ).run(now, userId);
          const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
            | Record<string, unknown>
            | undefined;
          if (updated) {
            io.emit('presence:updated', mapUserRow(updated));
          }
        }
      }
    });
  });

  // --- Health & Auth Bootstrap ---
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'MyBAZAARIO Connect' });
  });

  app.get('/api/auth/status', (_req, res) => {
    res.json({
      hasClaimedAdmin: hasClaimedAdminAccount(db),
      allowedDomain: ALLOWED_COMPANY_DOMAIN,
      inviteEnvConfigured: Boolean(process.env.MYBAZAARIO_INVITE_CODE?.trim()),
    });
  });

  // --- Dual OTP Authentication Endpoints (/send-otp, /verify-otp, /me, /logout) ---
  const handleSendOtp = async (req: Request, res: Response) => {
    const { identifier, mode, countryCode, inviteCode } = req.body ?? {};
    if (typeof identifier !== 'string' || !identifier.trim()) {
      res.status(400).json({ error: 'Enter your mobile number (+91) or company email.' });
      return;
    }

    const result = requestOtpForMember(db, SESSION_SECRET, {
      rawIdentifier: identifier,
      mode: mode === 'email' || mode === 'phone' ? mode : 'auto',
      countryCode: typeof countryCode === 'string' ? countryCode : '+91',
      inviteCode: typeof inviteCode === 'string' ? inviteCode : undefined,
    });

    if (!result.ok) {
      if (result.retryAfterSec) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
      }
      res.status(result.status).json({ error: result.error, retryAfterSec: result.retryAfterSec });
      return;
    }

    const liveDelivered = isLiveDeliveryConfiguredForChannel(result.channel);
    const devMode = process.env.NODE_ENV !== 'production';

    await deliverOtpNotification({
      channel: result.channel,
      destination: result.normalizedIdentifier,
      otpCode: result.otpCode,
      expiresInSec: result.expiresInSec,
    });

    res.json({
      ok: true,
      channel: result.channel,
      normalizedIdentifier: result.normalizedIdentifier,
      maskedIdentifier: result.maskedIdentifier,
      expiresInSec: result.expiresInSec,
      retryAfterSec: result.retryAfterSec,
      liveDelivered,
      devConsoleLogged: devMode,
      devOtpCode: devMode && !liveDelivered ? result.otpCode : undefined,
    });
  };

  const handleVerifyOtp = (req: Request, res: Response) => {
    const { identifier, otp, mode, countryCode, inviteCode } = req.body ?? {};
    if (typeof identifier !== 'string' || typeof otp !== 'string') {
      res.status(400).json({ error: 'Identifier and 6-digit OTP code are required.' });
      return;
    }

    const result = verifyOtpAndAuthenticate(db, SESSION_SECRET, {
      rawIdentifier: identifier,
      otpCode: otp,
      mode: mode === 'email' || mode === 'phone' ? mode : 'auto',
      countryCode: typeof countryCode === 'string' ? countryCode : '+91',
      inviteCode: typeof inviteCode === 'string' ? inviteCode : undefined,
    });

    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    setSessionCookies(res, result.accessToken, result.refreshToken);
    io.emit('member:updated', result.user);
    res.json({
      token: result.accessToken,
      user: result.user,
      needsOnboarding: result.needsOnboarding,
    });
  };

  const handleGetMe = (req: AuthedRequest, res: Response) => {
    res.json({
      token: req.authAccessToken ?? null,
      user: req.user,
      needsOnboarding: !req.user?.onboardingCompleted,
    });
  };

  const handleLogout = (req: Request, res: Response) => {
    const cookies = parseCookies(req.headers.cookie);
    const refreshCookie = cookies[REFRESH_TOKEN_COOKIE];
    if (refreshCookie) {
      const tokenHash = hashSessionToken(refreshCookie, SESSION_SECRET);
      db.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE token_hash = ?').run(
        new Date().toISOString(),
        tokenHash,
      );
    }
    clearSessionCookies(res);
    res.json({ ok: true });
  };

  app.post('/api/auth/send-otp', rateLimitAuth, handleSendOtp);
  app.post('/api/send-otp', rateLimitAuth, handleSendOtp);

  app.post('/api/auth/verify-otp', rateLimitAuth, handleVerifyOtp);
  app.post('/api/verify-otp', rateLimitAuth, handleVerifyOtp);

  app.get('/api/auth/me', requireAuth, handleGetMe);
  app.get('/api/me', requireAuth, handleGetMe);

  app.get('/api/auth/session', (req, res) => {
    const cookies = parseCookies(req.headers.cookie);
    const accessCookie = cookies[ACCESS_TOKEN_COOKIE];
    const refreshCookie = cookies[REFRESH_TOKEN_COOKIE];

    if (accessCookie) {
      const payload = verifyAuthToken(accessCookie, SESSION_SECRET, 'access');
      if (payload) {
        const row = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub) as
          | Record<string, unknown>
          | undefined;
        if (row && String(row.account_status) === 'active') {
          const user = mapUserRow(row);
          res.json({
            authenticated: true,
            token: accessCookie,
            user,
            needsOnboarding: !user.onboardingCompleted,
          });
          return;
        }
      }
    }

    if (refreshCookie) {
      const user = resolveUserFromRefreshToken(refreshCookie);
      if (user && user.accountStatus === 'active') {
        const rotatedAccess = signAuthToken(
          user.id,
          user.role,
          SESSION_SECRET,
          ACCESS_TOKEN_TTL_SEC,
        );
        res.cookie(
          ACCESS_TOKEN_COOKIE,
          rotatedAccess,
          getCookieOptions(ACCESS_TOKEN_TTL_SEC * 1000),
        );
        res.json({
          authenticated: true,
          token: rotatedAccess,
          user,
          needsOnboarding: !user.onboardingCompleted,
        });
        return;
      }
    }

    res.json({ authenticated: false });
  });

  app.post('/api/auth/logout', handleLogout);
  app.post('/api/logout', handleLogout);

  app.post('/api/auth/onboarding', requireAuth, rateLimitWrite, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const { name, department, role, avatarUrl } = req.body ?? {};
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
      res.status(400).json({ error: 'Display name must be between 2 and 80 characters.' });
      return;
    }
    const nextDept =
      typeof department === 'string' && department.trim().length >= 2
        ? department.trim().slice(0, 60)
        : req.user!.department;
    const nextRole: UserRole =
      req.user!.role === 'Admin'
        ? 'Admin'
        : typeof role === 'string' && VALID_ROLES.includes(role as UserRole) && role !== 'Admin'
          ? (role as UserRole)
          : req.user!.role;

    const cleanAvatar =
      typeof avatarUrl === 'string' &&
      (avatarUrl.startsWith('/api/avatars/') || avatarUrl.startsWith('/src/assets/'))
        ? avatarUrl.slice(0, 260)
        : avatarUrl === null
          ? null
          : req.user!.avatarUrl;

    db.prepare(
      'UPDATE users SET name = ?, department = ?, role = ?, avatar_url = ?, onboarding_completed = 1, last_seen_at = ? WHERE id = ?',
    ).run(
      name.trim(),
      nextDept,
      nextRole,
      cleanAvatar,
      new Date().toISOString(),
      userId,
    );

    const updated = mapUserRow(
      db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<
        string,
        unknown
      >,
    );
    io.emit('member:updated', updated);
    res.json({ user: updated });
  });

  app.post('/api/profile/avatar', requireAuth, rateLimitWrite, (req: AuthedRequest, res) => {
    upload.single('avatar')(req, res, (err) => {
      if (err) {
        res.status(400).json({ error: err.message || 'Avatar upload failed.' });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Please select an image file.' });
        return;
      }
      const mime = file.mimetype.split(';')[0].trim().toLowerCase();
      if (!mime.startsWith('image/')) {
        fs.unlink(file.path, () => {});
        res.status(400).json({ error: 'Profile photo must be a PNG, JPEG, WebP, or GIF image.' });
        return;
      }
      const avatarUrl = `/api/avatars/${encodeURIComponent(file.filename)}`;
      res.status(201).json({ avatarUrl });
    });
  });

  app.get('/api/avatars/:storedName', requireAuth, (req, res) => {
    const storedName = String(req.params.storedName);
    const safePath = resolveSafeUploadPath(UPLOADS_DIR, storedName);
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).json({ error: 'Avatar not found.' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(safePath);
  });

  app.post('/api/auth/register', rateLimitAuth, (req, res) => {
    const { name, email, phone, password, department, role, inviteCode } = req.body ?? {};

    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 80) {
      res.status(400).json({ error: 'Full name must be between 2 and 80 characters.' });
      return;
    }
    if (typeof email !== 'string' || !isCompanyEmailAllowed(email)) {
      res.status(403).json({
        error: `Access is restricted to authorized @${ALLOWED_COMPANY_DOMAIN} company email addresses.`,
      });
      return;
    }

    let normalizedPhone: string | null = null;
    if (typeof phone === 'string' && phone.trim()) {
      normalizedPhone = normalizePhoneNumber(phone, '+91');
      if (!normalizedPhone) {
        res.status(400).json({ error: 'Enter a valid mobile number (e.g. +91 9820100001).' });
        return;
      }
      const existingPhone = db
        .prepare('SELECT id FROM users WHERE phone = ?')
        .get(normalizedPhone) as { id: string } | undefined;
      if (existingPhone) {
        res.status(409).json({
          error: 'An account with this mobile number already exists. Please sign in with OTP.',
        });
        return;
      }
    }

    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password must be between 8 and 128 characters.' });
      return;
    }

    const normalizedEmail = normalizeEmail(email);
    const existing = db
      .prepare('SELECT id FROM users WHERE email = ?')
      .get(normalizedEmail) as { id: string } | undefined;
    if (existing) {
      res.status(409).json({
        error: 'An account with this @mybazaario.com email already exists. Please sign in.',
      });
      return;
    }

    const adminAlreadyClaimed = hasClaimedAdminAccount(db);
    let assignedRole: UserRole =
      typeof role === 'string' && VALID_ROLES.includes(role as UserRole) && role !== 'Admin'
        ? (role as UserRole)
        : 'Developer';
    const assignedDept =
      typeof department === 'string' && department.trim().length >= 2
        ? department.trim().slice(0, 60)
        : 'Tech / Development';

    let accountStatus: 'active' | 'pending' = 'pending';
    let usedInviteCode: string | null = null;

    if (!adminAlreadyClaimed) {
      // First-run Workspace Admin claim
      assignedRole = 'Admin';
      accountStatus = 'active';
    } else if (typeof inviteCode === 'string' && inviteCode.trim().length > 0) {
      const cleanCode = inviteCode.trim();
      const envInvite = process.env.MYBAZAARIO_INVITE_CODE?.trim();
      let envMatch = false;
      if (envInvite && envInvite.length === cleanCode.length) {
        envMatch = crypto.timingSafeEqual(
          Buffer.from(envInvite),
          Buffer.from(cleanCode),
        );
      }

      if (envMatch) {
        accountStatus = 'active';
      } else {
        const codeRow = db
          .prepare('SELECT * FROM invite_codes WHERE code = ?')
          .get(cleanCode) as Record<string, unknown> | undefined;
        if (!codeRow) {
          res.status(403).json({ error: 'Invalid MyBAZAARIO invite code.' });
          return;
        }
        if (Number(codeRow.uses_count) >= Number(codeRow.max_uses)) {
          res.status(403).json({ error: 'This invite code has reached its usage limit.' });
          return;
        }
        if (
          codeRow.expires_at &&
          new Date(String(codeRow.expires_at)).getTime() < Date.now()
        ) {
          res.status(403).json({ error: 'This invite code has expired.' });
          return;
        }
        accountStatus = 'active';
        usedInviteCode = cleanCode;
        if (VALID_ROLES.includes(codeRow.role as UserRole) && codeRow.role !== 'Admin') {
          assignedRole = codeRow.role as UserRole;
        }
      }
    }

    const userId = `user-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const passwordHash = hashPassword(password);

    const tx = db.transaction(() => {
      db.prepare(
        `
        INSERT INTO users (id, name, email, phone, password_hash, role, department, avatar_url, presence, custom_status, account_status, onboarding_completed, last_seen_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, '', ?, 1, ?, ?)
      `,
      ).run(
        userId,
        name.trim(),
        normalizedEmail,
        normalizedPhone,
        passwordHash,
        assignedRole,
        assignedDept,
        accountStatus === 'active' ? 'online' : 'offline',
        accountStatus,
        now,
        now,
      );

      if (accountStatus === 'active') {
        db.prepare(
          `INSERT OR IGNORE INTO authorized_members (id, email, phone, name, role, department, status, added_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
        ).run(
          `auth-${userId}`,
          normalizedEmail,
          normalizedPhone,
          name.trim(),
          assignedRole,
          assignedDept,
          userId,
          now,
        );
        enrollUserInDefaultWorkspace(db, userId);
      }

      if (usedInviteCode) {
        db.prepare(
          'UPDATE invite_codes SET uses_count = uses_count + 1 WHERE code = ?',
        ).run(usedInviteCode);
      }
    });

    tx();

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<
      string,
      unknown
    >;
    const user = mapUserRow(userRow);

    io.emit('member:updated', user);

    if (accountStatus === 'pending') {
      res.status(201).json({
        pendingApproval: true,
        user,
        message:
          'Registration submitted. A MyBAZAARIO Admin will approve your access shortly.',
      });
      return;
    }

    const { accessToken, refreshToken } = issueSessionTokensForUser(
      db,
      SESSION_SECRET,
      user,
    );
    setSessionCookies(res, accessToken, refreshToken);
    res.status(201).json({ token: accessToken, user, needsOnboarding: false });
  });

  app.post('/api/auth/login', rateLimitAuth, (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Company email and password are required.' });
      return;
    }
    const normalizedEmail = normalizeEmail(email);
    if (!isCompanyEmailAllowed(normalizedEmail)) {
      res.status(403).json({
        error: `Only @${ALLOWED_COMPANY_DOMAIN} accounts can sign in.`,
      });
      return;
    }

    const row = db
      .prepare('SELECT * FROM users WHERE email = ?')
      .get(normalizedEmail) as Record<string, unknown> | undefined;

    if (!row || !row.password_hash || !verifyPassword(password, String(row.password_hash))) {
      res.status(401).json({ error: 'Invalid company email or password.' });
      return;
    }

    const user = mapUserRow(row);
    if (user.accountStatus === 'pending') {
      res.status(403).json({
        error: 'Your account is pending Admin approval.',
        pendingApproval: true,
      });
      return;
    }
    if (user.accountStatus === 'suspended') {
      res.status(403).json({
        error: 'Your account has been suspended by an administrator.',
      });
      return;
    }

    const { accessToken, refreshToken } = issueSessionTokensForUser(
      db,
      SESSION_SECRET,
      user,
    );
    setSessionCookies(res, accessToken, refreshToken);
    res.json({ token: accessToken, user });
  });

  // --- Member Directory & Status ---
  app.get('/api/members', requireAuth, (req: AuthedRequest, res) => {
    const isAdmin = req.user?.role === 'Admin';
    const rows = (
      isAdmin
        ? db.prepare('SELECT * FROM users ORDER BY name ASC').all()
        : db
            .prepare("SELECT * FROM users WHERE account_status = 'active' ORDER BY name ASC")
            .all()
    ) as Array<Record<string, unknown>>;
    res.json({ members: rows.map(mapUserRow) });
  });

  app.patch('/api/members/me/status', requireAuth, rateLimitWrite, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const { presence, customStatus } = req.body ?? {};

    const validPresence: PresenceStatus[] = ['online', 'away', 'busy', 'offline'];
    const nextPresence =
      typeof presence === 'string' && validPresence.includes(presence as PresenceStatus)
        ? (presence as PresenceStatus)
        : req.user!.presence;
    const nextCustomStatus =
      typeof customStatus === 'string'
        ? customStatus.trim().slice(0, 80)
        : req.user!.customStatus;

    db.prepare(
      'UPDATE users SET presence = ?, custom_status = ?, last_seen_at = ? WHERE id = ?',
    ).run(nextPresence, nextCustomStatus, new Date().toISOString(), userId);

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<
      string,
      unknown
    >;
    const mapped = mapUserRow(updated);
    io.emit('presence:updated', mapped);
    res.json({ user: mapped });
  });

  // --- Admin Governance (Approvals & Invite Codes) ---
  app.post(
    '/api/admin/members/:id/status',
    requireAuth,
    requireAdmin,
    (req: AuthedRequest, res) => {
      const targetId = String(req.params.id);
      const { accountStatus, role, department } = req.body ?? {};
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as
        | Record<string, unknown>
        | undefined;
      if (!row) {
        res.status(404).json({ error: 'Member not found.' });
        return;
      }

      if (targetId === req.user!.id && accountStatus === 'suspended') {
        res.status(400).json({ error: 'You cannot suspend your own Admin account.' });
        return;
      }

      const nextStatus =
        accountStatus === 'active' ||
        accountStatus === 'pending' ||
        accountStatus === 'suspended'
          ? accountStatus
          : String(row.account_status);
      const nextRole =
        typeof role === 'string' && VALID_ROLES.includes(role as UserRole)
          ? role
          : String(row.role);
      const nextDept =
        typeof department === 'string' && department.trim().length >= 2
          ? department.trim().slice(0, 60)
          : String(row.department);

      db.transaction(() => {
        db.prepare(
          'UPDATE users SET account_status = ?, role = ?, department = ? WHERE id = ?',
        ).run(nextStatus, nextRole, nextDept, targetId);

        if (nextStatus === 'active') {
          enrollUserInDefaultWorkspace(db, targetId);
        }
      })();

      const updated = mapUserRow(
        db.prepare('SELECT * FROM users WHERE id = ?').get(targetId) as Record<
          string,
          unknown
        >,
      );
      io.emit('member:updated', updated);
      res.json({ member: updated });
    },
  );

  app.get('/api/admin/invites', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM invite_codes ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    res.json({
      invites: rows.map((r) => ({
        code: String(r.code),
        department: String(r.department),
        role: r.role as UserRole,
        createdBy: r.created_by ? String(r.created_by) : null,
        maxUses: Number(r.max_uses),
        usesCount: Number(r.uses_count),
        expiresAt: r.expires_at ? String(r.expires_at) : null,
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/admin/invites', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const { department, role, maxUses } = req.body ?? {};
    const assignedDept =
      typeof department === 'string' && department.trim().length >= 2
        ? department.trim().slice(0, 60)
        : 'Tech / Development';
    const assignedRole: UserRole =
      typeof role === 'string' && VALID_ROLES.includes(role as UserRole) && role !== 'Admin'
        ? (role as UserRole)
        : 'Developer';
    const safeMaxUses =
      typeof maxUses === 'number' && Number.isFinite(maxUses)
        ? Math.min(Math.max(Math.round(maxUses), 1), 100)
        : 15;

    const code = `MBZ-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

    db.prepare(
      `INSERT INTO invite_codes (code, department, role, created_by, max_uses, uses_count, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(code, assignedDept, assignedRole, req.user!.id, safeMaxUses, expiresAt, now);

    res.status(201).json({
      invite: {
        code,
        department: assignedDept,
        role: assignedRole,
        createdBy: req.user!.id,
        maxUses: safeMaxUses,
        usesCount: 0,
        expiresAt,
        createdAt: now,
      },
    });
  });

  // --- Admin Authorized Whitelist (OTP Access Control) ---
  app.get('/api/admin/authorized-members', requireAuth, requireAdmin, (_req, res) => {
    const rows = db
      .prepare('SELECT * FROM authorized_members ORDER BY created_at DESC')
      .all() as Array<Record<string, unknown>>;
    res.json({
      authorizedMembers: rows.map((r) => ({
        id: String(r.id),
        email: r.email ? String(r.email) : null,
        phone: r.phone ? String(r.phone) : null,
        name: String(r.name ?? ''),
        role: r.role as UserRole,
        department: String(r.department),
        status: r.status as 'active' | 'revoked',
        addedBy: r.added_by ? String(r.added_by) : null,
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post(
    '/api/admin/authorized-members',
    requireAuth,
    requireAdmin,
    (req: AuthedRequest, res) => {
      const { email, phone, name, department, role } = req.body ?? {};
      const cleanEmail =
        typeof email === 'string' && email.trim() ? normalizeEmail(email) : null;
      const cleanPhone =
        typeof phone === 'string' && phone.trim()
          ? normalizePhoneNumber(phone, '+91')
          : null;

      if (!cleanEmail && !cleanPhone) {
        res.status(400).json({ error: 'Provide a valid @mybazaario.com email or +91 phone number.' });
        return;
      }
      if (cleanEmail && !isCompanyEmailAllowed(cleanEmail)) {
        res.status(400).json({
          error: `Authorized emails must use the @${ALLOWED_COMPANY_DOMAIN} domain.`,
        });
        return;
      }
      if (typeof phone === 'string' && phone.trim() && !cleanPhone) {
        res.status(400).json({ error: 'Enter a valid mobile number (defaults to +91).' });
        return;
      }

      const assignedRole: UserRole =
        typeof role === 'string' && VALID_ROLES.includes(role as UserRole) && role !== 'Admin'
          ? (role as UserRole)
          : 'Developer';
      const assignedDept =
        typeof department === 'string' && department.trim().length >= 2
          ? department.trim().slice(0, 60)
          : 'Tech / Development';
      const cleanName = typeof name === 'string' ? name.trim().slice(0, 80) : '';
      const id = `auth-${crypto.randomUUID().slice(0, 12)}`;
      const now = new Date().toISOString();

      try {
        db.prepare(
          `INSERT INTO authorized_members (id, email, phone, name, role, department, status, added_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?)`,
        ).run(id, cleanEmail, cleanPhone, cleanName, assignedRole, assignedDept, req.user!.id, now);
      } catch {
        res.status(409).json({
          error: 'This email or mobile number is already in the authorized list.',
        });
        return;
      }

      res.status(201).json({
        authorizedMember: {
          id,
          email: cleanEmail,
          phone: cleanPhone,
          name: cleanName,
          role: assignedRole,
          department: assignedDept,
          status: 'active',
          addedBy: req.user!.id,
          createdAt: now,
        },
      });
    },
  );

  app.patch(
    '/api/admin/authorized-members/:id',
    requireAuth,
    requireAdmin,
    (req, res) => {
      const id = String(req.params.id);
      const { status } = req.body ?? {};
      if (status !== 'active' && status !== 'revoked') {
        res.status(400).json({ error: 'Invalid status.' });
        return;
      }
      const existing = db
        .prepare('SELECT * FROM authorized_members WHERE id = ?')
        .get(id) as Record<string, unknown> | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Whitelist entry not found.' });
        return;
      }
      db.prepare('UPDATE authorized_members SET status = ? WHERE id = ?').run(status, id);
      res.json({ ok: true, status });
    },
  );

  // --- Conversations & Channels ---
  app.get('/api/conversations', requireAuth, (req: AuthedRequest, res) => {
    const conversations = getUserConversations(db, req.user!.id);
    res.json({ conversations });
  });

  app.post('/api/conversations', requireAuth, rateLimitWrite, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const { type, name, description, department, memberIds, peerId } = req.body ?? {};
    const now = new Date().toISOString();

    if (type === 'direct') {
      if (typeof peerId !== 'string' || !peerId) {
        res.status(400).json({ error: 'Target team member is required.' });
        return;
      }
      const peer = db
        .prepare("SELECT id FROM users WHERE id = ? AND account_status = 'active'")
        .get(peerId) as { id: string } | undefined;
      if (!peer) {
        res.status(404).json({ error: 'Team member not found or inactive.' });
        return;
      }

      const existing = db
        .prepare(
          `
        SELECT c.id FROM conversations c
        JOIN conversation_members m1 ON m1.conversation_id = c.id AND m1.user_id = ?
        JOIN conversation_members m2 ON m2.conversation_id = c.id AND m2.user_id = ?
        WHERE c.type = 'direct'
        LIMIT 1
      `,
        )
        .get(userId, peerId) as { id: string } | undefined;

      if (existing) {
        const list = getUserConversations(db, userId);
        const found = list.find((c) => c.id === existing.id);
        res.json({ conversation: found });
        return;
      }

      const convId = `dm-${crypto.randomUUID().slice(0, 10)}`;
      db.transaction(() => {
        db.prepare(
          `INSERT INTO conversations (id, type, name, description, department, created_by, created_at, updated_at)
           VALUES (?, 'direct', '', '', NULL, ?, ?, ?)`,
        ).run(convId, userId, now, now);
        db.prepare(
          `INSERT INTO conversation_members (conversation_id, user_id, member_role, joined_at) VALUES (?, ?, 'member', ?)`,
        ).run(convId, userId, now);
        if (peerId !== userId) {
          db.prepare(
            `INSERT INTO conversation_members (conversation_id, user_id, member_role, joined_at) VALUES (?, ?, 'member', ?)`,
          ).run(convId, peerId, now);
        }
      })();

      for (const targetUid of new Set([userId, peerId])) {
        const sockets = userSockets.get(targetUid);
        if (sockets) {
          for (const sid of sockets) {
            io.sockets.sockets.get(sid)?.join(`conv:${convId}`);
          }
        }
        const summary = getUserConversations(db, targetUid).find((c) => c.id === convId);
        if (summary) {
          io.to(`user:${targetUid}`).emit('conversation:created', summary);
        }
      }

      const mine = getUserConversations(db, userId).find((c) => c.id === convId);
      res.status(201).json({ conversation: mine });
      return;
    }

    // Group or Department Channel
    if (type !== 'group' && type !== 'department') {
      res.status(400).json({ error: 'Invalid conversation type.' });
      return;
    }
    if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 64) {
      res.status(400).json({ error: 'Channel name must be between 2 and 64 characters.' });
      return;
    }

    const cleanName = name
      .trim()
      .toLowerCase()
      .replace(/^#/, '')
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9-_]/g, '');

    if (cleanName.length < 2) {
      res.status(400).json({ error: 'Channel name must contain alphanumeric characters.' });
      return;
    }

    const convId = `grp-${crypto.randomUUID().slice(0, 10)}`;
    const memberIdSet = new Set<string>([userId]);
    if (Array.isArray(memberIds)) {
      for (const m of memberIds) {
        if (typeof m === 'string') {
          const valid = db
            .prepare("SELECT id FROM users WHERE id = ? AND account_status = 'active'")
            .get(m);
          if (valid) memberIdSet.add(m);
        }
      }
    }

    db.transaction(() => {
      db.prepare(
        `INSERT INTO conversations (id, type, name, description, department, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        convId,
        type,
        cleanName,
        typeof description === 'string' ? description.trim().slice(0, 240) : '',
        typeof department === 'string' && department.trim() ? department.trim().slice(0, 60) : null,
        userId,
        now,
        now,
      );

      for (const uid of memberIdSet) {
        db.prepare(
          `INSERT INTO conversation_members (conversation_id, user_id, member_role, joined_at) VALUES (?, ?, ?, ?)`,
        ).run(convId, uid, uid === userId ? 'owner' : 'member', now);
      }

      db.prepare(
        `INSERT INTO messages (id, conversation_id, sender_id, body, message_type, created_at)
         VALUES (?, ?, ?, ?, 'system', ?)`,
      ).run(
        crypto.randomUUID(),
        convId,
        userId,
        `${req.user!.name} created #${cleanName}`,
        now,
      );
    })();

    for (const uid of memberIdSet) {
      const sockets = userSockets.get(uid);
      if (sockets) {
        for (const sid of sockets) {
          io.sockets.sockets.get(sid)?.join(`conv:${convId}`);
        }
      }
      const summary = getUserConversations(db, uid).find((c) => c.id === convId);
      if (summary) {
        io.to(`user:${uid}`).emit('conversation:created', summary);
      }
    }

    const mine = getUserConversations(db, userId).find((c) => c.id === convId);
    res.status(201).json({ conversation: mine });
  });

  app.get('/api/conversations/:id/details', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    const userId = req.user!.id;
    if (!isConversationMember(db, convId, userId)) {
      res.status(403).json({ error: 'Not a member of this conversation.' });
      return;
    }

    const memberRows = db
      .prepare(
        `
      SELECT u.id AS user_id, u.name, u.email, u.role, u.department, u.avatar_url, u.presence, u.custom_status, cm.member_role
      FROM conversation_members cm
      JOIN users u ON u.id = cm.user_id
      WHERE cm.conversation_id = ?
      ORDER BY u.name ASC
    `,
      )
      .all(convId) as Array<Record<string, unknown>>;

    const pinnedRows = db
      .prepare(
        `
      SELECT m.*, u.name AS sender_name, u.role AS sender_role, u.department AS sender_department, u.avatar_url AS sender_avatar_url
      FROM messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ? AND m.is_pinned = 1 AND m.deleted_at IS NULL
      ORDER BY m.seq DESC
    `,
      )
      .all(convId) as Array<Record<string, unknown>>;

    const actionRows = db
      .prepare(
        `
      SELECT m.*, u.name AS sender_name, u.role AS sender_role, u.department AS sender_department, u.avatar_url AS sender_avatar_url
      FROM messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ? AND m.is_action_item = 1 AND m.deleted_at IS NULL
      ORDER BY m.action_completed ASC, m.seq DESC
    `,
      )
      .all(convId) as Array<Record<string, unknown>>;

    const attachmentRows = db
      .prepare(
        `
      SELECT a.*, u.name AS uploader_name
      FROM attachments a
      JOIN users u ON u.id = a.uploader_id
      WHERE a.conversation_id = ? AND a.message_id IS NOT NULL
      ORDER BY a.created_at DESC
    `,
      )
      .all(convId) as Array<Record<string, unknown>>;

    res.json({
      members: memberRows.map((m) => ({
        userId: String(m.user_id),
        name: String(m.name),
        email: String(m.email),
        role: m.role,
        department: String(m.department),
        avatarUrl: m.avatar_url ? String(m.avatar_url) : null,
        presence: m.presence,
        customStatus: String(m.custom_status ?? ''),
        memberRole: m.member_role,
      })),
      pinnedMessages: hydrateMessageRows(db, pinnedRows, userId),
      actionItems: hydrateMessageRows(db, actionRows, userId),
      attachments: attachmentRows.map((a) => ({
        id: String(a.id),
        messageId: a.message_id ? String(a.message_id) : null,
        conversationId: String(a.conversation_id),
        uploaderId: String(a.uploader_id),
        uploaderName: String(a.uploader_name),
        originalName: String(a.original_name),
        storedName: String(a.stored_name),
        mimeType: String(a.mime_type),
        sizeBytes: Number(a.size_bytes),
        durationSec: a.duration_sec !== null ? Number(a.duration_sec) : null,
        url: `/api/uploads/${encodeURIComponent(String(a.stored_name))}`,
        createdAt: String(a.created_at),
      })),
    });
  });

  app.post(
    '/api/conversations/:id/members',
    requireAuth,
    rateLimitWrite,
    (req: AuthedRequest, res) => {
      const convId = String(req.params.id);
      const userId = req.user!.id;
      const { memberId } = req.body ?? {};
      if (!isConversationMember(db, convId, userId)) {
        res.status(403).json({ error: 'Not authorized for this channel.' });
        return;
      }
      const conv = db.prepare('SELECT type FROM conversations WHERE id = ?').get(convId) as
        | { type: string }
        | undefined;
      if (!conv || conv.type === 'direct') {
        res.status(400).json({ error: 'Cannot add extra members to a direct message.' });
        return;
      }
      if (typeof memberId !== 'string') {
        res.status(400).json({ error: 'Member ID required.' });
        return;
      }
      const target = db
        .prepare("SELECT id, name FROM users WHERE id = ? AND account_status = 'active'")
        .get(memberId) as { id: string; name: string } | undefined;
      if (!target) {
        res.status(404).json({ error: 'Active company member not found.' });
        return;
      }

      const now = new Date().toISOString();
      db.prepare(
        `INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, member_role, joined_at)
         VALUES (?, ?, 'member', ?)`,
      ).run(convId, memberId, now);

      const sockets = userSockets.get(memberId);
      if (sockets) {
        for (const sid of sockets) {
          io.sockets.sockets.get(sid)?.join(`conv:${convId}`);
        }
      }
      const summary = getUserConversations(db, memberId).find((c) => c.id === convId);
      if (summary) {
        io.to(`user:${memberId}`).emit('conversation:created', summary);
      }
      res.json({ ok: true });
    },
  );

  app.patch(
    '/api/conversations/:id/preferences',
    requireAuth,
    (req: AuthedRequest, res) => {
      const convId = String(req.params.id);
      const userId = req.user!.id;
      if (!isConversationMember(db, convId, userId)) {
        res.status(403).json({ error: 'Not a member of this conversation.' });
        return;
      }
      const { isPinned, isMuted, isArchived, markedUnread } = req.body ?? {};

      const current = db
        .prepare(
          'SELECT is_pinned, is_muted, is_archived, marked_unread FROM conversation_members WHERE conversation_id = ? AND user_id = ?',
        )
        .get(convId, userId) as Record<string, number>;

      db.prepare(
        `UPDATE conversation_members
         SET is_pinned = ?, is_muted = ?, is_archived = ?, marked_unread = ?
         WHERE conversation_id = ? AND user_id = ?`,
      ).run(
        typeof isPinned === 'boolean' ? (isPinned ? 1 : 0) : current.is_pinned,
        typeof isMuted === 'boolean' ? (isMuted ? 1 : 0) : current.is_muted,
        typeof isArchived === 'boolean' ? (isArchived ? 1 : 0) : current.is_archived,
        typeof markedUnread === 'boolean' ? (markedUnread ? 1 : 0) : current.marked_unread,
        convId,
        userId,
      );

      const updated = getUserConversations(db, userId).find((c) => c.id === convId);
      res.json({ conversation: updated });
    },
  );

  // --- Messages (Cursor Pagination, Send, Edit, Delete, Pin, Action Items, Reactions, Reads) ---
  app.get('/api/conversations/:id/messages', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    const userId = req.user!.id;
    if (!isConversationMember(db, convId, userId)) {
      res.status(403).json({ error: 'Access denied to this conversation.' });
      return;
    }

    const rawCursor = req.query.cursor;
    const cursorSeq =
      typeof rawCursor === 'string' && /^\d+$/.test(rawCursor)
        ? Number(rawCursor)
        : undefined;
    const rawLimit = req.query.limit;
    const limit =
      typeof rawLimit === 'string' && /^\d+$/.test(rawLimit) ? Number(rawLimit) : 35;
    const aroundId =
      typeof req.query.around === 'string' && req.query.around.trim()
        ? req.query.around.trim()
        : undefined;

    const page = aroundId
      ? getMessagesAroundId(db, convId, userId, aroundId, limit)
      : getMessagesCursorPage(db, convId, userId, cursorSeq, limit);

    // Mark fetched messages from others as at least delivered
    const now = new Date().toISOString();
    const markDelivered = db.prepare(`
      INSERT OR IGNORE INTO message_reads (message_id, user_id, status, updated_at)
      VALUES (?, ?, 'delivered', ?)
    `);
    for (const msg of page.messages) {
      if (msg.senderId !== userId) {
        markDelivered.run(msg.id, userId, now);
      }
    }

    res.json(page);
  });

  app.post(
    '/api/conversations/:id/messages',
    requireAuth,
    rateLimitWrite,
    (req: AuthedRequest, res) => {
      const convId = String(req.params.id);
      const userId = req.user!.id;
      if (!isConversationMember(db, convId, userId)) {
        res.status(403).json({ error: 'Access denied to this conversation.' });
        return;
      }

      const { body, replyToId, attachmentIds, messageType, isActionItem } = req.body ?? {};
      const cleanBody = typeof body === 'string' ? body.trim().slice(0, 4000) : '';
      const validAttachmentIds = Array.isArray(attachmentIds)
        ? attachmentIds.filter((id): id is string => typeof id === 'string')
        : [];

      if (!cleanBody && validAttachmentIds.length === 0) {
        res.status(400).json({ error: 'Message text or attachment is required.' });
        return;
      }

      let safeReplyToId: string | null = null;
      if (typeof replyToId === 'string' && replyToId) {
        const replyRow = db
          .prepare('SELECT id FROM messages WHERE id = ? AND conversation_id = ?')
          .get(replyToId, convId) as { id: string } | undefined;
        if (replyRow) safeReplyToId = replyRow.id;
      }

      const allowedTypes = new Set(['text', 'file', 'image', 'voice']);
      const safeType =
        typeof messageType === 'string' && allowedTypes.has(messageType)
          ? messageType
          : validAttachmentIds.length > 0
            ? 'file'
            : 'text';

      const linkPreviews = extractSafeUrls(cleanBody);
      const msgId = `msg-${crypto.randomUUID().slice(0, 12)}`;
      const now = new Date().toISOString();

      db.transaction(() => {
        db.prepare(
          `INSERT INTO messages (id, conversation_id, sender_id, body, message_type, reply_to_id, link_preview_json, is_action_item, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          msgId,
          convId,
          userId,
          cleanBody,
          safeType,
          safeReplyToId,
          JSON.stringify(linkPreviews),
          isActionItem ? 1 : 0,
          now,
        );

        for (const attId of validAttachmentIds) {
          db.prepare(
            `UPDATE attachments SET message_id = ? WHERE id = ? AND conversation_id = ? AND uploader_id = ?`,
          ).run(msgId, attId, convId, userId);
        }

        db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, convId);
        db.prepare(
          'UPDATE conversation_members SET is_archived = 0, marked_unread = 0 WHERE conversation_id = ? AND user_id = ?',
        ).run(convId, userId);
      })();

      const hydrated = hydrateMessageById(db, msgId, userId)!;
      const mentions = extractMentions(cleanBody);

      // Broadcast message to conversation room
      io.to(`conv:${convId}`).emit('message:created', hydrated);

      // Broadcast updated conversation summaries & mention alerts to each member
      const memberIds = getConversationMemberIds(db, convId);
      for (const memberId of memberIds) {
        const summary = getUserConversations(db, memberId).find((c) => c.id === convId);
        if (summary) {
          io.to(`user:${memberId}`).emit('conversation:updated', summary);
        }
        if (memberId !== userId && mentions.length > 0) {
          const memberRow = db
            .prepare('SELECT name, email FROM users WHERE id = ?')
            .get(memberId) as { name: string; email: string } | undefined;
          if (memberRow) {
            const first = memberRow.name.split(' ')[0].toLowerCase();
            const handle = memberRow.email.split('@')[0].toLowerCase();
            if (mentions.includes(first) || mentions.includes(handle) || mentions.includes('all')) {
              io.to(`user:${memberId}`).emit('notification:mention', {
                conversationId: convId,
                messageId: msgId,
                senderName: req.user!.name,
                preview: cleanBody.slice(0, 120),
              });
            }
          }
        }
      }

      res.status(201).json({ message: hydrated });
    },
  );

  app.post('/api/conversations/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const convId = String(req.params.id);
    const userId = req.user!.id;
    if (!isConversationMember(db, convId, userId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const now = new Date().toISOString();
    const unreadMsgs = db
      .prepare(
        `
      SELECT m.id FROM messages m
      WHERE m.conversation_id = ? AND m.sender_id != ? AND m.deleted_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM message_reads mr
          WHERE mr.message_id = m.id AND mr.user_id = ? AND mr.status = 'seen'
        )
    `,
      )
      .all(convId, userId, userId) as Array<{ id: string }>;

    const upsert = db.prepare(`
      INSERT INTO message_reads (message_id, user_id, status, updated_at)
      VALUES (?, ?, 'seen', ?)
      ON CONFLICT(message_id, user_id) DO UPDATE SET status = 'seen', updated_at = excluded.updated_at
    `);

    const tx = db.transaction(() => {
      for (const m of unreadMsgs) {
        upsert.run(m.id, userId, now);
      }
      db.prepare(
        'UPDATE conversation_members SET marked_unread = 0 WHERE conversation_id = ? AND user_id = ?',
      ).run(convId, userId);
    });
    tx();

    if (unreadMsgs.length > 0) {
      io.to(`conv:${convId}`).emit('message:read', {
        conversationId: convId,
        userId,
        messageIds: unreadMsgs.map((m) => m.id),
      });
    }

    const updatedConv = getUserConversations(db, userId).find((c) => c.id === convId);
    res.json({ ok: true, readCount: unreadMsgs.length, conversation: updatedConv });
  });

  app.patch('/api/messages/:id', requireAuth, rateLimitWrite, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const userId = req.user!.id;
    const { body } = req.body ?? {};
    if (typeof body !== 'string' || !body.trim()) {
      res.status(400).json({ error: 'Updated message text is required.' });
      return;
    }

    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId) as
      | Record<string, unknown>
      | undefined;
    if (!row || row.deleted_at) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (String(row.sender_id) !== userId) {
      res.status(403).json({ error: 'You can only edit your own messages.' });
      return;
    }

    const cleanBody = body.trim().slice(0, 4000);
    const linkPreviews = extractSafeUrls(cleanBody);
    const now = new Date().toISOString();

    db.prepare(
      'UPDATE messages SET body = ?, link_preview_json = ?, edited_at = ? WHERE id = ?',
    ).run(cleanBody, JSON.stringify(linkPreviews), now, msgId);

    const updated = hydrateMessageById(db, msgId, userId)!;
    io.to(`conv:${updated.conversationId}`).emit('message:updated', updated);
    res.json({ message: updated });
  });

  app.delete('/api/messages/:id', requireAuth, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const userId = req.user!.id;
    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId) as
      | Record<string, unknown>
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const convId = String(row.conversation_id);
    if (!isConversationMember(db, convId, userId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (String(row.sender_id) !== userId && req.user!.role !== 'Admin') {
      res.status(403).json({ error: 'Only the sender or an Admin can delete this message.' });
      return;
    }

    const now = new Date().toISOString();
    db.prepare(
      "UPDATE messages SET body = '', deleted_at = ?, is_pinned = 0 WHERE id = ?",
    ).run(now, msgId);

    const updated = hydrateMessageById(db, msgId, userId)!;
    io.to(`conv:${convId}`).emit('message:deleted', updated);
    broadcastToConversationMembers(convId, 'conversation:refresh', { conversationId: convId });
    res.json({ message: updated });
  });

  app.post('/api/messages/:id/pin', requireAuth, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const userId = req.user!.id;
    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId) as
      | Record<string, unknown>
      | undefined;
    if (!row || row.deleted_at) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const convId = String(row.conversation_id);
    if (!isConversationMember(db, convId, userId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const nextPinned = row.is_pinned ? 0 : 1;
    db.prepare('UPDATE messages SET is_pinned = ?, pinned_by = ? WHERE id = ?').run(
      nextPinned,
      nextPinned ? userId : null,
      msgId,
    );

    const updated = hydrateMessageById(db, msgId, userId)!;
    io.to(`conv:${convId}`).emit('message:updated', updated);
    res.json({ message: updated });
  });

  app.post('/api/messages/:id/action-item', requireAuth, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const userId = req.user!.id;
    const { toggleComplete } = req.body ?? {};
    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(msgId) as
      | Record<string, unknown>
      | undefined;
    if (!row || row.deleted_at) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    const convId = String(row.conversation_id);
    if (!isConversationMember(db, convId, userId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    if (toggleComplete) {
      const nextCompleted = row.action_completed ? 0 : 1;
      db.prepare(
        'UPDATE messages SET is_action_item = 1, action_completed = ? WHERE id = ?',
      ).run(nextCompleted, msgId);
    } else {
      const nextAction = row.is_action_item ? 0 : 1;
      db.prepare(
        'UPDATE messages SET is_action_item = ?, action_completed = CASE WHEN ? = 0 THEN 0 ELSE action_completed END WHERE id = ?',
      ).run(nextAction, nextAction, msgId);
    }

    const updated = hydrateMessageById(db, msgId, userId)!;
    io.to(`conv:${convId}`).emit('message:updated', updated);
    res.json({ message: updated });
  });

  app.post('/api/messages/:id/reactions', requireAuth, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const userId = req.user!.id;
    const { emoji } = req.body ?? {};
    if (typeof emoji !== 'string' || emoji.trim().length === 0 || emoji.length > 16) {
      res.status(400).json({ error: 'Valid reaction emoji required.' });
      return;
    }

    const row = db.prepare('SELECT conversation_id, deleted_at FROM messages WHERE id = ?').get(msgId) as
      | { conversation_id: string; deleted_at: string | null }
      | undefined;
    if (!row || row.deleted_at) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (!isConversationMember(db, row.conversation_id, userId)) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const cleanEmoji = emoji.trim();
    const existing = db
      .prepare(
        'SELECT 1 FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
      )
      .get(msgId, userId, cleanEmoji);

    if (existing) {
      db.prepare(
        'DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
      ).run(msgId, userId, cleanEmoji);
    } else {
      db.prepare(
        'INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)',
      ).run(msgId, userId, cleanEmoji, new Date().toISOString());
    }

    const updated = hydrateMessageById(db, msgId, userId)!;
    io.to(`conv:${row.conversation_id}`).emit('message:updated', updated);
    res.json({ message: updated });
  });

  // --- Workspace Action Items & Search ---
  app.get('/api/action-items', requireAuth, (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const rows = db
      .prepare(
        `
      SELECT m.*, u.name AS sender_name, u.role AS sender_role, u.department AS sender_department, u.avatar_url AS sender_avatar_url,
             c.name AS conv_name, c.type AS conv_type
      FROM messages m
      JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
      JOIN conversations c ON c.id = m.conversation_id
      JOIN users u ON u.id = m.sender_id
      WHERE (m.is_action_item = 1 OR m.is_pinned = 1) AND m.deleted_at IS NULL
      ORDER BY m.action_completed ASC, m.seq DESC
      LIMIT 60
    `,
      )
      .all(userId) as Array<Record<string, unknown>>;

    const items = hydrateMessageRows(db, rows, userId);
    const convLookup = new Map(getUserConversations(db, userId).map((c) => [c.id, c.name]));

    res.json({
      items: items.map((item) => ({
        ...item,
        conversationName: convLookup.get(item.conversationId) ?? 'Channel',
      })),
    });
  });

  app.get('/api/search', requireAuth, (req: AuthedRequest, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const results = searchWorkspace(db, req.user!.id, q);
    res.json(results);
  });

  // --- Backend Filter Engine (Messages, Conversations, Saved Contacts, Saved Messages & Presets) ---
  app.get('/api/filter/messages', requireAuth, (req: AuthedRequest, res) => {
    const str = (v: unknown): string | undefined =>
      typeof v === 'string' && v.trim() ? v.trim() : undefined;

    const results = queryFilteredMessages(db, req.user!.id, {
      q: str(req.query.q),
      conversationId: str(req.query.conversationId),
      senderId: str(req.query.senderId),
      department: str(req.query.department),
      messageType: str(req.query.messageType) as
        | 'all'
        | 'text'
        | 'image'
        | 'file'
        | 'voice'
        | undefined,
      flag: str(req.query.flag) as
        | 'all'
        | 'saved'
        | 'pinned'
        | 'action_open'
        | 'action_done'
        | 'has_links'
        | 'has_attachments'
        | undefined,
      savedTag: str(req.query.savedTag),
      dateFrom: str(req.query.dateFrom),
      dateTo: str(req.query.dateTo),
      sort: req.query.sort === 'oldest' ? 'oldest' : 'newest',
      limit:
        typeof req.query.limit === 'string' && /^\d+$/.test(req.query.limit)
          ? Number(req.query.limit)
          : 40,
      offset:
        typeof req.query.offset === 'string' && /^\d+$/.test(req.query.offset)
          ? Number(req.query.offset)
          : 0,
    });
    res.json(results);
  });

  app.get('/api/filter/conversations', requireAuth, (req: AuthedRequest, res) => {
    const str = (v: unknown): string | undefined =>
      typeof v === 'string' && v.trim() ? v.trim() : undefined;

    const allowedViews = new Set([
      'all',
      'unread',
      'channels',
      'direct',
      'archived',
      'pinned',
      'muted',
      'has_files',
    ]);
    const rawView = str(req.query.view);
    const view =
      rawView && allowedViews.has(rawView)
        ? (rawView as
            | 'all'
            | 'unread'
            | 'channels'
            | 'direct'
            | 'archived'
            | 'pinned'
            | 'muted'
            | 'has_files')
        : 'all';

    const result = queryFilteredConversations(db, req.user!.id, {
      q: str(req.query.q),
      view,
      department: str(req.query.department),
    });
    res.json(result);
  });

  app.get('/api/contacts', requireAuth, (req: AuthedRequest, res) => {
    const str = (v: unknown): string | undefined =>
      typeof v === 'string' && v.trim() ? v.trim() : undefined;

    const result = queryFilteredContacts(db, req.user!.id, {
      q: str(req.query.q),
      category: str(req.query.category) as
        | 'all'
        | 'team'
        | 'merchant'
        | 'vendor'
        | 'support'
        | 'leadership'
        | undefined,
      department: str(req.query.department),
      favoritesOnly: req.query.favoritesOnly === 'true' || req.query.favoritesOnly === '1',
      visibility: str(req.query.visibility) as 'all' | 'private' | 'team' | undefined,
      sort:
        req.query.sort === 'name_asc' || req.query.sort === 'recent'
          ? req.query.sort
          : 'favorites_first',
    });
    res.json(result);
  });

  app.post('/api/contacts', requireAuth, rateLimitWrite, (req: AuthedRequest, res) => {
    const result = createSavedContact(db, req.user!.id, req.body ?? {});
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if (result.contact.visibility === 'team') {
      io.emit('contact:updated', result.contact);
    } else {
      io.to(`user:${req.user!.id}`).emit('contact:updated', result.contact);
    }
    res.status(201).json({ contact: result.contact });
  });

  app.patch('/api/contacts/:id', requireAuth, rateLimitWrite, (req: AuthedRequest, res) => {
    const contactId = String(req.params.id);
    const result = updateSavedContact(
      db,
      req.user!.id,
      req.user!.role,
      contactId,
      req.body ?? {},
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if (result.contact.visibility === 'team') {
      io.emit('contact:updated', result.contact);
    } else {
      io.to(`user:${req.user!.id}`).emit('contact:updated', result.contact);
    }
    res.json({ contact: result.contact });
  });

  app.delete('/api/contacts/:id', requireAuth, rateLimitWrite, (req: AuthedRequest, res) => {
    const contactId = String(req.params.id);
    const result = deleteSavedContact(db, req.user!.id, req.user!.role, contactId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    io.emit('contact:deleted', { id: contactId });
    res.json({ ok: true, id: contactId });
  });

  app.post('/api/messages/:id/save', requireAuth, rateLimitWrite, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const { tag, note, toggle } = req.body ?? {};
    const result = saveMessageForUser(db, req.user!.id, msgId, {
      tag: typeof tag === 'string' ? tag : undefined,
      note: typeof note === 'string' ? note : undefined,
      toggle: Boolean(toggle),
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    io.to(`user:${req.user!.id}`).emit('message:saved', result.message);
    res.json({ saved: result.saved, message: result.message });
  });

  app.delete('/api/messages/:id/save', requireAuth, rateLimitWrite, (req: AuthedRequest, res) => {
    const msgId = String(req.params.id);
    const result = unsaveMessageForUser(db, req.user!.id, msgId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    if (result.message) {
      io.to(`user:${req.user!.id}`).emit('message:saved', result.message);
    }
    res.json({ saved: false, message: result.message });
  });

  app.get('/api/filter/presets', requireAuth, (req: AuthedRequest, res) => {
    const presets = listFilterPresets(db, req.user!.id);
    res.json({ presets });
  });

  app.post('/api/filter/presets', requireAuth, rateLimitWrite, (req: AuthedRequest, res) => {
    const { name, scope, filters } = req.body ?? {};
    const result = createFilterPreset(
      db,
      req.user!.id,
      typeof name === 'string' ? name : '',
      scope === 'contacts' || scope === 'chats' ? scope : 'messages',
      filters && typeof filters === 'object' ? (filters as Record<string, unknown>) : {},
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({ preset: result.preset });
  });

  app.delete('/api/filter/presets/:id', requireAuth, (req: AuthedRequest, res) => {
    const deleted = deleteFilterPreset(db, req.user!.id, String(req.params.id));
    if (!deleted) {
      res.status(404).json({ error: 'Filter preset not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // --- Secure File & Voice Note Uploads ---
  app.post(
    '/api/uploads',
    requireAuth,
    rateLimitWrite,
    (req: AuthedRequest, res: Response) => {
      upload.single('file')(req, res, (err) => {
        if (err) {
          res.status(400).json({ error: err.message || 'File upload failed.' });
          return;
        }
        const file = req.file;
        const conversationId =
          typeof req.body?.conversationId === 'string' ? req.body.conversationId : '';
        const durationSec = sanitizeVoiceDurationSec(req.body?.durationSec);

        if (!file) {
          res.status(400).json({ error: 'No file provided.' });
          return;
        }
        if (file.size <= 0) {
          fs.unlink(file.path, () => {});
          res.status(400).json({ error: 'Uploaded audio or file cannot be empty.' });
          return;
        }
        if (!conversationId || !isConversationMember(db, conversationId, req.user!.id)) {
          fs.unlink(file.path, () => {});
          res.status(403).json({ error: 'Not authorized to upload to this conversation.' });
          return;
        }

        const attId = `att-${crypto.randomUUID().slice(0, 12)}`;
        const now = new Date().toISOString();
        const safeOriginal = path.basename(file.originalname).slice(0, 180) || 'attachment';

        db.prepare(
          `INSERT INTO attachments (id, message_id, conversation_id, uploader_id, original_name, stored_name, mime_type, size_bytes, duration_sec, created_at)
           VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          attId,
          conversationId,
          req.user!.id,
          safeOriginal,
          file.filename,
          file.mimetype.split(';')[0].trim().toLowerCase(),
          file.size,
          durationSec,
          now,
        );

        res.status(201).json({
          attachment: {
            id: attId,
            messageId: null,
            conversationId,
            uploaderId: req.user!.id,
            originalName: safeOriginal,
            storedName: file.filename,
            mimeType: file.mimetype.split(';')[0].trim().toLowerCase(),
            sizeBytes: file.size,
            durationSec,
            url: `/api/uploads/${encodeURIComponent(file.filename)}`,
            createdAt: now,
          },
        });
      });
    },
  );

  app.get('/api/uploads/:storedName', requireAuth, (req: AuthedRequest, res) => {
    const storedName = String(req.params.storedName);
    const safePath = resolveSafeUploadPath(UPLOADS_DIR, storedName);
    if (!safePath) {
      res.status(400).json({ error: 'Invalid attachment reference.' });
      return;
    }

    const row = db
      .prepare('SELECT conversation_id, original_name, mime_type FROM attachments WHERE stored_name = ?')
      .get(storedName) as
      | { conversation_id: string; original_name: string; mime_type: string }
      | undefined;

    if (!row) {
      res.status(404).json({ error: 'Attachment not found.' });
      return;
    }
    if (!isConversationMember(db, row.conversation_id, req.user!.id)) {
      res.status(403).json({ error: 'Access denied to attachment.' });
      return;
    }
    if (!fs.existsSync(safePath)) {
      res.status(404).json({ error: 'File unavailable on storage.' });
      return;
    }

    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${row.original_name.replace(/"/g, '')}"`,
    );
    res.sendFile(safePath);
  });

  // --- Vite / Static Frontend Serving ---
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`MyBAZAARIO Connect listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MyBAZAARIO Connect server:', err);
  process.exit(1);
});
