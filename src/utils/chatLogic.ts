import type { ConversationSummary, LinkPreview } from '../types/chat';

export const ALLOWED_COMPANY_DOMAIN = 'mybazaario.com';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isCompanyEmailAllowed(
  email: string,
  domain: string = ALLOWED_COMPANY_DOMAIN,
): boolean {
  const normalized = normalizeEmail(email);
  const atIndex = normalized.lastIndexOf('@');
  if (atIndex <= 0) return false;
  const local = normalized.slice(0, atIndex);
  const host = normalized.slice(atIndex + 1);
  if (!local || local.includes(' ') || host !== domain.toLowerCase()) {
    return false;
  }
  return /^[a-z0-9._+-]+$/.test(local);
}

export function extractSafeUrls(text: string): LinkPreview[] {
  if (!text) return [];
  const urlRegex = /https?:\/\/[^\s<>"{}|\\^`[\]]+/gi;
  const matches = text.match(urlRegex) || [];
  const seen = new Set<string>();
  const previews: LinkPreview[] = [];

  for (const raw of matches) {
    const cleaned = raw.replace(/[.,!?;:)]+$/, '');
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        continue;
      }
      if (seen.has(parsed.href)) continue;
      seen.add(parsed.href);
      const pathPart =
        parsed.pathname && parsed.pathname !== '/'
          ? parsed.pathname.slice(0, 48)
          : '';
      previews.push({
        url: parsed.href,
        hostname: parsed.hostname,
        title: `${parsed.hostname}${pathPart}`,
        snippet: `Verified external link (${parsed.protocol.replace(':', '')})`,
      });
    } catch {
      // Ignore malformed URLs
    }
  }

  return previews.slice(0, 3);
}

export function extractMentions(text: string): string[] {
  if (!text) return [];
  const regex = /(?:^|\s)@([a-zA-Z0-9._-]{2,32})/g;
  const mentions: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const handle = match[1].toLowerCase();
    if (!mentions.includes(handle)) {
      mentions.push(handle);
    }
  }
  return mentions;
}

export function formatDateSeparator(isoDate: string, now: Date = new Date()): string {
  const target = new Date(isoDate);
  if (Number.isNaN(target.getTime())) return '';

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfTarget = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate(),
  );
  const diffDays = Math.round(
    (startOfToday.getTime() - startOfTarget.getTime()) / (1000 * 60 * 60 * 24),
  );

  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';

  return target.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: target.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}

export function formatMessageTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

export function formatDuration(seconds: number | null): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function sortConversations(
  items: ConversationSummary[],
): ConversationSummary[] {
  return [...items].sort((a, b) => {
    if (a.isPinned !== b.isPinned) {
      return a.isPinned ? -1 : 1;
    }
    const aTime = a.lastMessage?.createdAt ?? a.updatedAt;
    const bTime = b.lastMessage?.createdAt ?? b.updatedAt;
    return bTime.localeCompare(aTime);
  });
}

export function buildMessageReferenceLink(
  conversationId: string,
  messageId: string,
): string {
  return `?chat=${encodeURIComponent(conversationId)}&msg=${encodeURIComponent(messageId)}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'MB';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function splitSearchHighlight(
  text: string,
  query: string,
): Array<{ text: string; match: boolean }> {
  const trimmed = query.trim();
  if (!text || !trimmed) {
    return text ? [{ text, match: false }] : [];
  }
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  const lowerQuery = trimmed.toLowerCase();
  return parts
    .filter((p) => p.length > 0)
    .map((part) => ({
      text: part,
      match: part.toLowerCase() === lowerQuery,
    }));
}

const PREFERRED_AUDIO_MIMES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/ogg',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
];

export function pickSupportedAudioMimeType(
  isTypeSupported?: (mime: string) => boolean,
): string {
  if (typeof isTypeSupported !== 'function') return '';
  for (const mime of PREFERRED_AUDIO_MIMES) {
    try {
      if (isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Ignore probe failure for unsupported codec string
    }
  }
  return '';
}

export function getAudioExtensionForMime(mimeType: string): string {
  const base = mimeType.split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp4' || base === 'audio/m4a' || base === 'audio/x-m4a') {
    return 'm4a';
  }
  if (base === 'audio/ogg') return 'ogg';
  if (base === 'audio/mpeg') return 'mp3';
  if (base === 'audio/wav' || base === 'audio/x-wav') return 'wav';
  if (base === 'audio/aac') return 'aac';
  return 'webm';
}

export function sanitizeVoiceDurationSec(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.min(Math.max(Math.round(num), 1), 3600);
}

export function getMicrophoneErrorMessage(errorName?: string): string {
  switch (errorName) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Microphone access was denied. Enable mic permissions in your browser settings.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No microphone device was detected.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Microphone is currently in use by another application.';
    case 'SecurityError':
      return 'Microphone recording requires a secure (HTTPS or localhost) context.';
    default:
      return 'Unable to start voice recording. Check microphone permissions.';
  }
}

export interface CountryCallingCode {
  code: string;
  label: string;
  short: string;
}

export const COUNTRY_CALLING_CODES: CountryCallingCode[] = [
  { code: '+91', label: 'India (+91)', short: 'IN +91' },
  { code: '+1', label: 'United States (+1)', short: 'US +1' },
  { code: '+44', label: 'United Kingdom (+44)', short: 'UK +44' },
  { code: '+971', label: 'UAE (+971)', short: 'AE +971' },
  { code: '+65', label: 'Singapore (+65)', short: 'SG +65' },
  { code: '+61', label: 'Australia (+61)', short: 'AU +61' },
];

export function detectIdentifierKind(raw: string): 'email' | 'phone' | 'unknown' {
  const trimmed = raw.trim();
  if (!trimmed) return 'unknown';
  if (trimmed.includes('@') || /[a-zA-Z]/.test(trimmed)) {
    return trimmed.includes('@') ? 'email' : 'unknown';
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 6) return 'phone';
  return 'unknown';
}

export function normalizePhoneNumber(
  raw: string,
  defaultCountryCode: string = '+91',
): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const cleanDefault = defaultCountryCode.startsWith('+')
    ? `+${defaultCountryCode.slice(1).replace(/\D/g, '')}`
    : `+${defaultCountryCode.replace(/\D/g, '')}`;

  if (trimmed.startsWith('+')) {
    const digits = trimmed.slice(1).replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) {
      return null;
    }
    return `+${digits}`;
  }

  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;

  // Handle India local trunk 0-prefix or 91-prefix when defaultCountryCode is +91
  if (cleanDefault === '+91') {
    if (digits.length === 11 && digits.startsWith('0')) {
      digits = digits.slice(1);
    } else if (digits.length === 12 && digits.startsWith('91')) {
      return `+${digits}`;
    }
  }

  if (digits.length === 10) {
    if (cleanDefault === '+91' && !/^[6-9]\d{9}$/.test(digits)) {
      return null;
    }
    return `${cleanDefault}${digits}`;
  }

  if (digits.length >= 11 && digits.length <= 15 && !digits.startsWith('0')) {
    return `+${digits}`;
  }

  return null;
}

export function isValidStandardEmail(raw: string): boolean {
  const normalized = normalizeEmail(raw);
  return /^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(normalized);
}

export function parseAuthIdentifier(
  raw: string,
  options?: { mode?: 'auto' | 'email' | 'phone'; countryCode?: string },
): { channel: 'email' | 'phone'; normalized: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const mode = options?.mode ?? 'auto';
  const countryCode = options?.countryCode ?? '+91';

  if (mode === 'email' || (mode === 'auto' && trimmed.includes('@'))) {
    if (!isValidStandardEmail(trimmed)) return null;
    return { channel: 'email', normalized: normalizeEmail(trimmed) };
  }

  if (mode === 'phone' || mode === 'auto') {
    const normalizedPhone = normalizePhoneNumber(trimmed, countryCode);
    if (!normalizedPhone) return null;
    return { channel: 'phone', normalized: normalizedPhone };
  }

  return null;
}

export function maskIdentifier(
  channel: 'email' | 'phone',
  normalized: string,
): string {
  if (channel === 'email') {
    const [local, domain] = normalized.split('@');
    if (!local || !domain) return normalized;
    const prefix = local.slice(0, Math.min(2, local.length));
    return `${prefix}***@${domain}`;
  }
  if (normalized.length <= 6) return normalized;
  const knownCodes = [...COUNTRY_CALLING_CODES]
    .map((c) => c.code)
    .sort((a, b) => b.length - a.length);
  const matchedCode = knownCodes.find((code) => normalized.startsWith(code));
  const cc =
    matchedCode ??
    (normalized.startsWith('+') && normalized.length > 11
      ? normalized.slice(0, normalized.length - 10)
      : '');
  const tail = normalized.slice(-4);
  return `${cc ? `${cc} ` : ''}••••••${tail}`;
}

export function parseOtpPaste(raw: string, length: number = 6): string {
  return raw.replace(/\D/g, '').slice(0, length);
}
