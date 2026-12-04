import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMessageReferenceLink,
  detectIdentifierKind,
  extractMentions,
  extractSafeUrls,
  formatDateSeparator,
  formatDuration,
  formatFileSize,
  getAudioExtensionForMime,
  getInitials,
  getMicrophoneErrorMessage,
  isCompanyEmailAllowed,
  maskIdentifier,
  normalizePhoneNumber,
  parseAuthIdentifier,
  parseOtpPaste,
  pickSupportedAudioMimeType,
  sanitizeVoiceDurationSec,
  sortConversations,
  splitSearchHighlight,
} from './chatLogic';
import type { ConversationSummary } from '../types/chat';

test('isCompanyEmailAllowed enforces @mybazaario.com domain strictly', () => {
  assert.equal(isCompanyEmailAllowed('aarav@mybazaario.com'), true);
  assert.equal(isCompanyEmailAllowed('Priya.Sharma@MyBazaario.com'), true);
  assert.equal(isCompanyEmailAllowed('attacker@gmail.com'), false);
  assert.equal(isCompanyEmailAllowed('fake@mybazaario.com.evil.org'), false);
  assert.equal(isCompanyEmailAllowed('no-at-symbol'), false);
  assert.equal(isCompanyEmailAllowed('@mybazaario.com'), false);
});

test('extractSafeUrls allows only http/https and strips trailing punctuation', () => {
  const urls = extractSafeUrls(
    'Check https://docs.mybazaario.com/onboarding, and ignore javascript:alert(1) or data:text/html,hi.',
  );
  assert.equal(urls.length, 1);
  assert.equal(urls[0].url, 'https://docs.mybazaario.com/onboarding');
  assert.equal(urls[0].hostname, 'docs.mybazaario.com');
});

test('extractMentions extracts unique lowercase handles', () => {
  assert.deepEqual(
    extractMentions('Hey @Aarav and @priya_ops, please sync with @aarav!'),
    ['aarav', 'priya_ops'],
  );
});

test('formatDateSeparator labels Today, Yesterday, and older dates accurately', () => {
  const now = new Date(2026, 10, 23, 14, 0, 0);
  assert.equal(
    formatDateSeparator(new Date(2026, 10, 23, 9, 15, 0).toISOString(), now),
    'Today',
  );
  assert.equal(
    formatDateSeparator(new Date(2026, 10, 22, 18, 0, 0).toISOString(), now),
    'Yesterday',
  );
  const older = formatDateSeparator(new Date(2026, 10, 10, 12, 0, 0).toISOString(), now);
  assert.equal(older, 'Nov 10');
});

test('formatFileSize and formatDuration format byte and time strings consistently', () => {
  assert.equal(formatFileSize(0), '0 B');
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.0 MB');
  assert.equal(formatDuration(65), '1:05');
  assert.equal(formatDuration(8), '0:08');
});

test('sortConversations places pinned chats first then sorts by latest activity descending', () => {
  const base: Omit<ConversationSummary, 'id' | 'name' | 'isPinned' | 'updatedAt' | 'lastMessage'> = {
    type: 'group',
    description: '',
    department: null,
    isMuted: false,
    isArchived: false,
    markedUnread: false,
    unreadCount: 0,
    otherMember: null,
    memberCount: 3,
  };
  const items: ConversationSummary[] = [
    {
      ...base,
      id: 'c1',
      name: 'Recent Unpinned',
      isPinned: false,
      updatedAt: '2026-11-23T12:00:00.000Z',
      lastMessage: {
        id: 'm1',
        senderId: 'u1',
        senderName: 'Aarav',
        body: 'hi',
        messageType: 'text',
        createdAt: '2026-11-23T12:00:00.000Z',
        deletedAt: null,
      },
    },
    {
      ...base,
      id: 'c2',
      name: 'Older Pinned',
      isPinned: true,
      updatedAt: '2026-11-23T08:00:00.000Z',
      lastMessage: null,
    },
  ];
  const sorted = sortConversations(items);
  assert.deepEqual(
    sorted.map((c) => c.id),
    ['c2', 'c1'],
  );
});

test('buildMessageReferenceLink and getInitials produce deterministic strings', () => {
  assert.equal(
    buildMessageReferenceLink('conv-1', 'msg 2'),
    '?chat=conv-1&msg=msg%202',
  );
  assert.equal(getInitials('Priya Sharma'), 'PS');
  assert.equal(getInitials('Aarav'), 'AA');
});

test('splitSearchHighlight splits case-insensitive matches safely including regex chars', () => {
  assert.deepEqual(splitSearchHighlight('East Hub dispatch cutover', 'hub'), [
    { text: 'East ', match: false },
    { text: 'Hub', match: true },
    { text: ' dispatch cutover', match: false },
  ]);
  assert.deepEqual(splitSearchHighlight('Batch #MB-408 (ready)', '#mb-408'), [
    { text: 'Batch ', match: false },
    { text: '#MB-408', match: true },
    { text: ' (ready)', match: false },
  ]);
  assert.deepEqual(splitSearchHighlight('Hello world', '   '), [
    { text: 'Hello world', match: false },
  ]);
});

test('voice note helpers pick supported MIME type, map extension, clamp duration, and format mic errors', () => {
  assert.equal(
    pickSupportedAudioMimeType((m) => m === 'audio/mp4' || m === 'audio/wav'),
    'audio/mp4',
  );
  assert.equal(pickSupportedAudioMimeType(() => false), '');
  assert.equal(pickSupportedAudioMimeType(undefined), '');

  assert.equal(getAudioExtensionForMime('audio/webm;codecs=opus'), 'webm');
  assert.equal(getAudioExtensionForMime('audio/mp4;codecs=mp4a.40.2'), 'm4a');
  assert.equal(getAudioExtensionForMime('audio/ogg;codecs=opus'), 'ogg');
  assert.equal(getAudioExtensionForMime('audio/mpeg'), 'mp3');
  assert.equal(getAudioExtensionForMime('audio/x-wav'), 'wav');

  assert.equal(sanitizeVoiceDurationSec('12.7'), 13);
  assert.equal(sanitizeVoiceDurationSec(0), null);
  assert.equal(sanitizeVoiceDurationSec(-5), null);
  assert.equal(sanitizeVoiceDurationSec(99999), 3600);
  assert.equal(sanitizeVoiceDurationSec('abc'), null);

  assert.match(getMicrophoneErrorMessage('NotAllowedError'), /denied/i);
  assert.match(getMicrophoneErrorMessage('NotFoundError'), /no microphone/i);
});

test('dual OTP identifier helpers normalize +91 mobile numbers, detect channels, mask targets, and parse pasted OTPs', () => {
  assert.equal(detectIdentifierKind('priya.sharma@mybazaario.com'), 'email');
  assert.equal(detectIdentifierKind('98201 00001'), 'phone');
  assert.equal(detectIdentifierKind('+91 9820100001'), 'phone');
  assert.equal(detectIdentifierKind('abc'), 'unknown');

  assert.equal(normalizePhoneNumber('98201 00001'), '+919820100001');
  assert.equal(normalizePhoneNumber('09820100001'), '+919820100001');
  assert.equal(normalizePhoneNumber('+91-98201-00001'), '+919820100001');
  assert.equal(normalizePhoneNumber('4155551234', '+1'), '+14155551234');
  assert.equal(normalizePhoneNumber('12345'), null);
  assert.equal(normalizePhoneNumber('1234567890', '+91'), null); // invalid Indian prefix

  assert.deepEqual(parseAuthIdentifier('Priya.Sharma@MyBazaario.com'), {
    channel: 'email',
    normalized: 'priya.sharma@mybazaario.com',
  });
  assert.deepEqual(parseAuthIdentifier('9820100001', { countryCode: '+91' }), {
    channel: 'phone',
    normalized: '+919820100001',
  });
  assert.equal(parseAuthIdentifier('not-valid'), null);

  assert.equal(maskIdentifier('email', 'priya.sharma@mybazaario.com'), 'pr***@mybazaario.com');
  assert.equal(maskIdentifier('phone', '+919820100001'), '+91 ••••••0001');

  assert.equal(parseOtpPaste('Your code: 482-910!'), '482910');
  assert.equal(parseOtpPaste('123456789'), '123456');
});
