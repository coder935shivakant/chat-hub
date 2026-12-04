import type Database from 'better-sqlite3';
import crypto from 'node:crypto';
import type {
  ContactFilterParams,
  ConversationFilterParams,
  ConversationSummary,
  FilterPresetRecord,
  FilteredContactsResponse,
  FilteredMessagesResponse,
  MessageFilterParams,
  MessageItem,
  PresenceStatus,
  SavedContactCategory,
  SavedContactRecord,
  SavedContactVisibility,
  UserRole,
} from '../src/types/chat';
import {
  isValidStandardEmail,
  normalizeEmail,
  normalizePhoneNumber,
} from '../src/utils/chatLogic';
import {
  escapeLikePattern,
  getUserConversations,
  hydrateMessageById,
  hydrateMessageRows,
  isConversationMember,
} from './queries';

const VALID_CATEGORIES = new Set<SavedContactCategory>([
  'team',
  'merchant',
  'vendor',
  'support',
  'leadership',
]);

const VALID_VISIBILITIES = new Set<SavedContactVisibility>(['private', 'team']);
const VALID_SAVED_TAGS = new Set<string>([
  'Important',
  'Decision',
  'Follow-up',
  'Reference',
  'Merchant Info',
]);

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function mapContactRow(row: Record<string, unknown>): SavedContactRecord {
  return {
    id: String(row.id),
    ownerId: String(row.owner_id),
    ownerName: row.owner_name ? String(row.owner_name) : undefined,
    linkedUserId: row.linked_user_id ? String(row.linked_user_id) : null,
    linkedUserPresence: row.linked_user_presence
      ? (String(row.linked_user_presence) as PresenceStatus)
      : null,
    linkedUserAvatarUrl: row.linked_user_avatar_url
      ? String(row.linked_user_avatar_url)
      : null,
    fullName: String(row.full_name),
    phone: String(row.phone ?? ''),
    email: String(row.email ?? ''),
    companyOrHub: String(row.company_or_hub ?? ''),
    department: String(row.department ?? ''),
    designation: String(row.designation ?? ''),
    category: (VALID_CATEGORIES.has(row.category as SavedContactCategory)
      ? row.category
      : 'team') as SavedContactCategory,
    city: String(row.city ?? ''),
    notes: String(row.notes ?? ''),
    isFavorite: Boolean(row.is_favorite),
    visibility: (row.visibility === 'team' ? 'team' : 'private') as SavedContactVisibility,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function queryFilteredMessages(
  db: Database.Database,
  viewerUserId: string,
  params: MessageFilterParams,
): FilteredMessagesResponse {
  const whereClauses: string[] = [
    'cm.user_id = ?',
    'm.deleted_at IS NULL',
    "m.message_type != 'system'",
  ];
  const args: unknown[] = [viewerUserId];

  const q = typeof params.q === 'string' ? params.q.trim() : '';
  if (q) {
    const like = `%${escapeLikePattern(q)}%`;
    whereClauses.push(
      `(m.body LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR m.link_preview_json LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM attachments a WHERE a.message_id = m.id AND a.original_name LIKE ? ESCAPE '\\'))`,
    );
    args.push(like, like, like, like);
  }

  if (params.conversationId && params.conversationId !== 'all') {
    whereClauses.push('m.conversation_id = ?');
    args.push(params.conversationId);
  }

  if (params.senderId && params.senderId !== 'all') {
    whereClauses.push('m.sender_id = ?');
    args.push(params.senderId);
  }

  if (params.department && params.department !== 'all') {
    whereClauses.push('(c.department = ? OR u.department = ?)');
    args.push(params.department, params.department);
  }

  if (params.messageType && params.messageType !== 'all') {
    if (
      params.messageType === 'text' ||
      params.messageType === 'image' ||
      params.messageType === 'file' ||
      params.messageType === 'voice'
    ) {
      whereClauses.push('m.message_type = ?');
      args.push(params.messageType);
    }
  }

  switch (params.flag) {
    case 'saved':
      whereClauses.push(
        'EXISTS (SELECT 1 FROM saved_messages sm WHERE sm.message_id = m.id AND sm.user_id = ?)',
      );
      args.push(viewerUserId);
      if (params.savedTag && params.savedTag !== 'all') {
        whereClauses.push(
          'EXISTS (SELECT 1 FROM saved_messages sm2 WHERE sm2.message_id = m.id AND sm2.user_id = ? AND sm2.tag = ?)',
        );
        args.push(viewerUserId, params.savedTag);
      }
      break;
    case 'pinned':
      whereClauses.push('m.is_pinned = 1');
      break;
    case 'action_open':
      whereClauses.push('m.is_action_item = 1 AND m.action_completed = 0');
      break;
    case 'action_done':
      whereClauses.push('m.is_action_item = 1 AND m.action_completed = 1');
      break;
    case 'has_links':
      whereClauses.push("m.link_preview_json != '[]' AND m.link_preview_json != ''");
      break;
    case 'has_attachments':
      whereClauses.push('EXISTS (SELECT 1 FROM attachments att WHERE att.message_id = m.id)');
      break;
    default:
      if (params.savedTag && params.savedTag !== 'all') {
        whereClauses.push(
          'EXISTS (SELECT 1 FROM saved_messages sm2 WHERE sm2.message_id = m.id AND sm2.user_id = ? AND sm2.tag = ?)',
        );
        args.push(viewerUserId, params.savedTag);
      }
      break;
  }

  if (params.dateFrom && ISO_DAY_RE.test(params.dateFrom)) {
    whereClauses.push('m.created_at >= ?');
    args.push(`${params.dateFrom}T00:00:00.000Z`);
  }

  if (params.dateTo && ISO_DAY_RE.test(params.dateTo)) {
    whereClauses.push('m.created_at <= ?');
    args.push(`${params.dateTo}T23:59:59.999Z`);
  }

  const whereSql = whereClauses.join(' AND ');
  const orderSql = params.sort === 'oldest' ? 'm.seq ASC' : 'm.seq DESC';
  const safeLimit = Math.min(Math.max(Number(params.limit) || 40, 1), 100);
  const safeOffset = Math.max(Number(params.offset) || 0, 0);

  const totalRow = db
    .prepare(
      `
      SELECT COUNT(*) AS cnt
      FROM messages m
      JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
      JOIN conversations c ON c.id = m.conversation_id
      JOIN users u ON u.id = m.sender_id
      WHERE ${whereSql}
    `,
    )
    .get(...args) as { cnt: number };

  const rows = db
    .prepare(
      `
      SELECT m.*, u.name AS sender_name, u.role AS sender_role, u.department AS sender_department, u.avatar_url AS sender_avatar_url,
             c.name AS conv_name, c.type AS conv_type
      FROM messages m
      JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
      JOIN conversations c ON c.id = m.conversation_id
      JOIN users u ON u.id = m.sender_id
      WHERE ${whereSql}
      ORDER BY ${orderSql}
      LIMIT ? OFFSET ?
    `,
    )
    .all(...args, safeLimit, safeOffset) as Array<Record<string, unknown>>;

  const convLookup = new Map(
    getUserConversations(db, viewerUserId).map((c) => [
      c.id,
      { name: c.type === 'direct' ? c.name : `#${c.name}`, type: c.type },
    ]),
  );

  const hydrated = hydrateMessageRows(db, rows, viewerUserId);
  const messages = hydrated.map((m) => {
    const convInfo = convLookup.get(m.conversationId);
    return {
      ...m,
      conversationName: convInfo?.name ?? 'Channel',
      conversationType: convInfo?.type ?? 'group',
    };
  });

  const totalCount = Number(totalRow?.cnt ?? 0);
  return {
    messages,
    totalCount,
    hasMore: safeOffset + messages.length < totalCount,
  };
}

export function queryFilteredConversations(
  db: Database.Database,
  viewerUserId: string,
  params: ConversationFilterParams,
): { conversations: ConversationSummary[]; totalCount: number } {
  const allConversations = getUserConversations(db, viewerUserId);

  let fileConvIds: Set<string> | null = null;
  if (params.view === 'has_files') {
    const rows = db
      .prepare(
        `
        SELECT DISTINCT a.conversation_id
        FROM attachments a
        JOIN conversation_members cm ON cm.conversation_id = a.conversation_id
        WHERE cm.user_id = ? AND a.message_id IS NOT NULL
      `,
      )
      .all(viewerUserId) as Array<{ conversation_id: string }>;
    fileConvIds = new Set(rows.map((r) => r.conversation_id));
  }

  const qLower = typeof params.q === 'string' ? params.q.trim().toLowerCase() : '';
  const dept = typeof params.department === 'string' ? params.department.trim() : '';

  const filtered = allConversations.filter((conv) => {
    const view = params.view || 'all';
    if (view === 'archived') {
      if (!conv.isArchived) return false;
    } else {
      if (conv.isArchived) return false;
      if (view === 'unread' && conv.unreadCount === 0 && !conv.markedUnread) return false;
      if (view === 'channels' && conv.type === 'direct') return false;
      if (view === 'direct' && conv.type !== 'direct') return false;
      if (view === 'pinned' && !conv.isPinned) return false;
      if (view === 'muted' && !conv.isMuted) return false;
      if (view === 'has_files' && fileConvIds && !fileConvIds.has(conv.id)) return false;
    }

    if (dept && dept !== 'all') {
      const targetDept = conv.department || conv.otherMember?.department || '';
      if (targetDept !== dept) return false;
    }

    if (qLower) {
      const matchesName = conv.name.toLowerCase().includes(qLower);
      const matchesDesc = conv.description.toLowerCase().includes(qLower);
      const matchesDept = (conv.department || '').toLowerCase().includes(qLower);
      const matchesOther =
        conv.otherMember &&
        (conv.otherMember.name.toLowerCase().includes(qLower) ||
          conv.otherMember.email.toLowerCase().includes(qLower) ||
          conv.otherMember.department.toLowerCase().includes(qLower));
      if (!matchesName && !matchesDesc && !matchesDept && !matchesOther) {
        return false;
      }
    }

    return true;
  });

  return {
    conversations: filtered,
    totalCount: filtered.length,
  };
}

export function queryFilteredContacts(
  db: Database.Database,
  viewerUserId: string,
  params: ContactFilterParams,
): FilteredContactsResponse {
  const whereClauses: string[] = ["(sc.owner_id = ? OR sc.visibility = 'team')"];
  const args: unknown[] = [viewerUserId];

  const q = typeof params.q === 'string' ? params.q.trim() : '';
  if (q) {
    const like = `%${escapeLikePattern(q)}%`;
    whereClauses.push(
      `(sc.full_name LIKE ? ESCAPE '\\' OR sc.phone LIKE ? ESCAPE '\\' OR sc.email LIKE ? ESCAPE '\\' OR sc.company_or_hub LIKE ? ESCAPE '\\' OR sc.department LIKE ? ESCAPE '\\' OR sc.designation LIKE ? ESCAPE '\\' OR sc.city LIKE ? ESCAPE '\\' OR sc.notes LIKE ? ESCAPE '\\')`,
    );
    args.push(like, like, like, like, like, like, like, like);
  }

  if (params.category && params.category !== 'all' && VALID_CATEGORIES.has(params.category)) {
    whereClauses.push('sc.category = ?');
    args.push(params.category);
  }

  if (params.department && params.department !== 'all') {
    whereClauses.push('sc.department = ?');
    args.push(params.department);
  }

  if (params.favoritesOnly) {
    whereClauses.push('sc.is_favorite = 1');
  }

  if (params.visibility && params.visibility !== 'all' && VALID_VISIBILITIES.has(params.visibility)) {
    if (params.visibility === 'private') {
      whereClauses.push("sc.owner_id = ? AND sc.visibility = 'private'");
      args.push(viewerUserId);
    } else {
      whereClauses.push("sc.visibility = 'team'");
    }
  }

  let orderSql = 'sc.is_favorite DESC, sc.full_name COLLATE NOCASE ASC';
  if (params.sort === 'name_asc') {
    orderSql = 'sc.full_name COLLATE NOCASE ASC';
  } else if (params.sort === 'recent') {
    orderSql = 'sc.updated_at DESC';
  }

  const rows = db
    .prepare(
      `
      SELECT
        sc.*,
        owner.name AS owner_name,
        linked.presence AS linked_user_presence,
        linked.avatar_url AS linked_user_avatar_url
      FROM saved_contacts sc
      LEFT JOIN users owner ON owner.id = sc.owner_id
      LEFT JOIN users linked ON linked.id = sc.linked_user_id
      WHERE ${whereClauses.join(' AND ')}
      ORDER BY ${orderSql}
      LIMIT 200
    `,
    )
    .all(...args) as Array<Record<string, unknown>>;

  const contacts = rows.map(mapContactRow);
  return { contacts, totalCount: contacts.length };
}

export interface ContactInputPayload {
  linkedUserId?: string | null;
  fullName: string;
  phone?: string;
  email?: string;
  companyOrHub?: string;
  department?: string;
  designation?: string;
  category?: SavedContactCategory;
  city?: string;
  notes?: string;
  isFavorite?: boolean;
  visibility?: SavedContactVisibility;
}

export type ContactMutationResult =
  | { ok: true; contact: SavedContactRecord }
  | { ok: false; status: number; error: string };

export function createSavedContact(
  db: Database.Database,
  ownerId: string,
  input: ContactInputPayload,
): ContactMutationResult {
  const fullName = typeof input.fullName === 'string' ? input.fullName.trim().slice(0, 100) : '';
  if (fullName.length < 2) {
    return { ok: false, status: 400, error: 'Contact name must be at least 2 characters.' };
  }

  let cleanEmail = '';
  if (typeof input.email === 'string' && input.email.trim()) {
    const normalized = normalizeEmail(input.email);
    if (!isValidStandardEmail(normalized)) {
      return { ok: false, status: 400, error: 'Enter a valid email address.' };
    }
    cleanEmail = normalized;
  }

  let cleanPhone = '';
  if (typeof input.phone === 'string' && input.phone.trim()) {
    const normalized = normalizePhoneNumber(input.phone, '+91');
    if (!normalized) {
      return { ok: false, status: 400, error: 'Enter a valid phone number (e.g. +91 9820100001).' };
    }
    cleanPhone = normalized;
  }

  if (!cleanEmail && !cleanPhone && !(input.companyOrHub?.trim() || input.notes?.trim())) {
    return {
      ok: false,
      status: 400,
      error: 'Provide at least a phone number, email address, hub, or note.',
    };
  }

  let validLinkedId: string | null = null;
  if (typeof input.linkedUserId === 'string' && input.linkedUserId.trim()) {
    const linked = db
      .prepare("SELECT id FROM users WHERE id = ? AND account_status = 'active'")
      .get(input.linkedUserId.trim()) as { id: string } | undefined;
    if (linked) {
      validLinkedId = linked.id;
    }
  }

  const category: SavedContactCategory =
    input.category && VALID_CATEGORIES.has(input.category) ? input.category : 'team';
  const visibility: SavedContactVisibility =
    input.visibility && VALID_VISIBILITIES.has(input.visibility) ? input.visibility : 'private';

  const id = `contact-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();

  db.prepare(
    `
    INSERT INTO saved_contacts (
      id, owner_id, linked_user_id, full_name, phone, email, company_or_hub,
      department, designation, category, city, notes, is_favorite, visibility, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `,
  ).run(
    id,
    ownerId,
    validLinkedId,
    fullName,
    cleanPhone,
    cleanEmail,
    typeof input.companyOrHub === 'string' ? input.companyOrHub.trim().slice(0, 100) : '',
    typeof input.department === 'string' ? input.department.trim().slice(0, 60) : '',
    typeof input.designation === 'string' ? input.designation.trim().slice(0, 80) : '',
    category,
    typeof input.city === 'string' ? input.city.trim().slice(0, 60) : '',
    typeof input.notes === 'string' ? input.notes.trim().slice(0, 800) : '',
    input.isFavorite ? 1 : 0,
    visibility,
    now,
    now,
  );

  const row = db
    .prepare(
      `
      SELECT sc.*, owner.name AS owner_name, linked.presence AS linked_user_presence, linked.avatar_url AS linked_user_avatar_url
      FROM saved_contacts sc
      LEFT JOIN users owner ON owner.id = sc.owner_id
      LEFT JOIN users linked ON linked.id = sc.linked_user_id
      WHERE sc.id = ?
    `,
    )
    .get(id) as Record<string, unknown>;

  return { ok: true, contact: mapContactRow(row) };
}

export function updateSavedContact(
  db: Database.Database,
  actorUserId: string,
  actorRole: UserRole,
  contactId: string,
  patch: Partial<ContactInputPayload>,
): ContactMutationResult {
  const existing = db
    .prepare('SELECT * FROM saved_contacts WHERE id = ?')
    .get(contactId) as Record<string, unknown> | undefined;

  if (!existing) {
    return { ok: false, status: 404, error: 'Saved contact not found.' };
  }

  const isOwner = String(existing.owner_id) === actorUserId;
  const isTeamAdmin = actorRole === 'Admin' && String(existing.visibility) === 'team';
  if (!isOwner && !isTeamAdmin) {
    return { ok: false, status: 403, error: 'You do not have permission to edit this contact.' };
  }

  const nextName =
    typeof patch.fullName === 'string'
      ? patch.fullName.trim().slice(0, 100)
      : String(existing.full_name);
  if (nextName.length < 2) {
    return { ok: false, status: 400, error: 'Contact name must be at least 2 characters.' };
  }

  let nextEmail = String(existing.email ?? '');
  if (typeof patch.email === 'string') {
    if (!patch.email.trim()) {
      nextEmail = '';
    } else {
      const normalized = normalizeEmail(patch.email);
      if (!isValidStandardEmail(normalized)) {
        return { ok: false, status: 400, error: 'Enter a valid email address.' };
      }
      nextEmail = normalized;
    }
  }

  let nextPhone = String(existing.phone ?? '');
  if (typeof patch.phone === 'string') {
    if (!patch.phone.trim()) {
      nextPhone = '';
    } else {
      const normalized = normalizePhoneNumber(patch.phone, '+91');
      if (!normalized) {
        return { ok: false, status: 400, error: 'Enter a valid phone number.' };
      }
      nextPhone = normalized;
    }
  }

  const nextCategory =
    patch.category && VALID_CATEGORIES.has(patch.category)
      ? patch.category
      : (String(existing.category) as SavedContactCategory);
  const nextVisibility =
    patch.visibility && VALID_VISIBILITIES.has(patch.visibility)
      ? patch.visibility
      : (String(existing.visibility) as SavedContactVisibility);

  const now = new Date().toISOString();
  db.prepare(
    `
    UPDATE saved_contacts
    SET full_name = ?, phone = ?, email = ?, company_or_hub = ?, department = ?,
        designation = ?, category = ?, city = ?, notes = ?, is_favorite = ?,
        visibility = ?, updated_at = ?
    WHERE id = ?
  `,
  ).run(
    nextName,
    nextPhone,
    nextEmail,
    typeof patch.companyOrHub === 'string'
      ? patch.companyOrHub.trim().slice(0, 100)
      : String(existing.company_or_hub ?? ''),
    typeof patch.department === 'string'
      ? patch.department.trim().slice(0, 60)
      : String(existing.department ?? ''),
    typeof patch.designation === 'string'
      ? patch.designation.trim().slice(0, 80)
      : String(existing.designation ?? ''),
    nextCategory,
    typeof patch.city === 'string'
      ? patch.city.trim().slice(0, 60)
      : String(existing.city ?? ''),
    typeof patch.notes === 'string'
      ? patch.notes.trim().slice(0, 800)
      : String(existing.notes ?? ''),
    typeof patch.isFavorite === 'boolean'
      ? patch.isFavorite
        ? 1
        : 0
      : Number(existing.is_favorite),
    nextVisibility,
    now,
    contactId,
  );

  const updated = db
    .prepare(
      `
      SELECT sc.*, owner.name AS owner_name, linked.presence AS linked_user_presence, linked.avatar_url AS linked_user_avatar_url
      FROM saved_contacts sc
      LEFT JOIN users owner ON owner.id = sc.owner_id
      LEFT JOIN users linked ON linked.id = sc.linked_user_id
      WHERE sc.id = ?
    `,
    )
    .get(contactId) as Record<string, unknown>;

  return { ok: true, contact: mapContactRow(updated) };
}

export function deleteSavedContact(
  db: Database.Database,
  actorUserId: string,
  actorRole: UserRole,
  contactId: string,
): { ok: true } | { ok: false; status: number; error: string } {
  const existing = db
    .prepare('SELECT owner_id, visibility FROM saved_contacts WHERE id = ?')
    .get(contactId) as { owner_id: string; visibility: string } | undefined;

  if (!existing) {
    return { ok: false, status: 404, error: 'Saved contact not found.' };
  }

  const isOwner = existing.owner_id === actorUserId;
  const isTeamAdmin = actorRole === 'Admin' && existing.visibility === 'team';
  if (!isOwner && !isTeamAdmin) {
    return { ok: false, status: 403, error: 'You do not have permission to delete this contact.' };
  }

  db.prepare('DELETE FROM saved_contacts WHERE id = ?').run(contactId);
  return { ok: true };
}

export function saveMessageForUser(
  db: Database.Database,
  userId: string,
  messageId: string,
  params?: { tag?: string; note?: string; toggle?: boolean },
):
  | { ok: true; saved: boolean; message: MessageItem }
  | { ok: false; status: number; error: string } {
  const row = db
    .prepare('SELECT id, conversation_id, deleted_at FROM messages WHERE id = ?')
    .get(messageId) as
    | { id: string; conversation_id: string; deleted_at: string | null }
    | undefined;

  if (!row || row.deleted_at) {
    return { ok: false, status: 404, error: 'Message not found.' };
  }

  if (!isConversationMember(db, row.conversation_id, userId)) {
    return { ok: false, status: 403, error: 'Access denied to this conversation.' };
  }

  const existing = db
    .prepare('SELECT id FROM saved_messages WHERE user_id = ? AND message_id = ?')
    .get(userId, messageId) as { id: string } | undefined;

  if (existing && params?.toggle) {
    db.prepare('DELETE FROM saved_messages WHERE id = ?').run(existing.id);
    const updated = hydrateMessageById(db, messageId, userId)!;
    return { ok: true, saved: false, message: updated };
  }

  const cleanTag =
    typeof params?.tag === 'string' && VALID_SAVED_TAGS.has(params.tag.trim())
      ? params.tag.trim()
      : 'Important';
  const cleanNote =
    typeof params?.note === 'string' ? params.note.trim().slice(0, 400) : '';
  const now = new Date().toISOString();

  if (existing) {
    db.prepare(
      'UPDATE saved_messages SET tag = ?, note = ?, updated_at = ? WHERE id = ?',
    ).run(cleanTag, cleanNote, now, existing.id);
  } else {
    db.prepare(
      `INSERT INTO saved_messages (id, user_id, message_id, tag, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(`sm-${crypto.randomUUID().slice(0, 12)}`, userId, messageId, cleanTag, cleanNote, now, now);
  }

  const updated = hydrateMessageById(db, messageId, userId)!;
  return { ok: true, saved: true, message: updated };
}

export function unsaveMessageForUser(
  db: Database.Database,
  userId: string,
  messageId: string,
):
  | { ok: true; message: MessageItem | null }
  | { ok: false; status: number; error: string } {
  const row = db
    .prepare('SELECT conversation_id FROM messages WHERE id = ?')
    .get(messageId) as { conversation_id: string } | undefined;

  if (row && !isConversationMember(db, row.conversation_id, userId)) {
    return { ok: false, status: 403, error: 'Access denied.' };
  }

  db.prepare('DELETE FROM saved_messages WHERE user_id = ? AND message_id = ?').run(
    userId,
    messageId,
  );

  const updated = hydrateMessageById(db, messageId, userId);
  return { ok: true, message: updated };
}

export function listFilterPresets(
  db: Database.Database,
  userId: string,
): FilterPresetRecord[] {
  const rows = db
    .prepare(
      'SELECT * FROM saved_filter_presets WHERE user_id = ? ORDER BY created_at DESC LIMIT 30',
    )
    .all(userId) as Array<Record<string, unknown>>;

  return rows.map((r) => {
    let filters: Record<string, unknown> = {};
    try {
      filters = JSON.parse(String(r.filter_json || '{}')) as Record<string, unknown>;
    } catch {
      filters = {};
    }
    return {
      id: String(r.id),
      userId: String(r.user_id),
      name: String(r.name),
      scope: (r.scope === 'contacts' || r.scope === 'chats' ? r.scope : 'messages') as
        | 'messages'
        | 'contacts'
        | 'chats',
      filters,
      createdAt: String(r.created_at),
    };
  });
}

export function createFilterPreset(
  db: Database.Database,
  userId: string,
  name: string,
  scope: 'messages' | 'contacts' | 'chats',
  filters: Record<string, unknown>,
): { ok: true; preset: FilterPresetRecord } | { ok: false; status: number; error: string } {
  const cleanName = typeof name === 'string' ? name.trim().slice(0, 60) : '';
  if (cleanName.length < 2) {
    return { ok: false, status: 400, error: 'Preset name must be at least 2 characters.' };
  }
  const safeScope = scope === 'contacts' || scope === 'chats' ? scope : 'messages';
  const id = `preset-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  const serialized = JSON.stringify(filters ?? {}).slice(0, 2000);

  db.prepare(
    `INSERT INTO saved_filter_presets (id, user_id, name, scope, filter_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, cleanName, safeScope, serialized, now);

  return {
    ok: true,
    preset: {
      id,
      userId,
      name: cleanName,
      scope: safeScope,
      filters: filters ?? {},
      createdAt: now,
    },
  };
}

export function deleteFilterPreset(
  db: Database.Database,
  userId: string,
  presetId: string,
): boolean {
  const result = db
    .prepare('DELETE FROM saved_filter_presets WHERE id = ? AND user_id = ?')
    .run(presetId, userId);
  return result.changes > 0;
}
