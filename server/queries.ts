import type Database from 'better-sqlite3';
import type {
  AttachmentItem,
  ConversationMemberInfo,
  ConversationSummary,
  LinkPreview,
  MemberUser,
  MessageItem,
  MessageReactionSummary,
  MessageReplyPreview,
  SearchResultsPayload,
} from '../src/types/chat';
import { sortConversations } from '../src/utils/chatLogic';

export function mapUserRow(row: Record<string, unknown>): MemberUser {
  return {
    id: String(row.id),
    name: String(row.name),
    email: String(row.email),
    phone: row.phone ? String(row.phone) : null,
    role: row.role as MemberUser['role'],
    department: String(row.department),
    avatarUrl: row.avatar_url ? String(row.avatar_url) : null,
    presence: row.presence as MemberUser['presence'],
    customStatus: String(row.custom_status ?? ''),
    accountStatus: row.account_status as MemberUser['accountStatus'],
    onboardingCompleted: row.onboarding_completed === undefined ? true : Boolean(row.onboarding_completed),
    lastSeenAt: String(row.last_seen_at),
    createdAt: String(row.created_at),
  };
}

export function isConversationMember(
  db: Database.Database,
  conversationId: string,
  userId: string,
): boolean {
  const row = db
    .prepare(
      'SELECT 1 FROM conversation_members WHERE conversation_id = ? AND user_id = ? LIMIT 1',
    )
    .get(conversationId, userId);
  return Boolean(row);
}

export function getConversationMemberIds(
  db: Database.Database,
  conversationId: string,
): string[] {
  const rows = db
    .prepare('SELECT user_id FROM conversation_members WHERE conversation_id = ?')
    .all(conversationId) as Array<{ user_id: string }>;
  return rows.map((r) => r.user_id);
}

export function getUserConversations(
  db: Database.Database,
  userId: string,
): ConversationSummary[] {
  const memberships = db
    .prepare(
      `
      SELECT
        c.id,
        c.type,
        c.name,
        c.description,
        c.department,
        c.updated_at,
        cm.is_pinned,
        cm.is_muted,
        cm.is_archived,
        cm.marked_unread,
        cm.last_read_message_id
      FROM conversation_members cm
      JOIN conversations c ON c.id = cm.conversation_id
      WHERE cm.user_id = ?
    `,
    )
    .all(userId) as Array<Record<string, unknown>>;

  const getLastMsgStmt = db.prepare(`
    SELECT m.id, m.seq, m.sender_id, u.name AS sender_name, m.body, m.message_type, m.created_at, m.deleted_at
    FROM messages m
    JOIN users u ON u.id = m.sender_id
    WHERE m.conversation_id = ?
    ORDER BY m.seq DESC
    LIMIT 1
  `);

  const getMembersStmt = db.prepare(`
    SELECT u.id AS user_id, u.name, u.email, u.role, u.department, u.avatar_url, u.presence, u.custom_status, cm.member_role
    FROM conversation_members cm
    JOIN users u ON u.id = cm.user_id
    WHERE cm.conversation_id = ?
  `);

  const getUnreadCountStmt = db.prepare(`
    SELECT COUNT(*) AS cnt
    FROM messages m
    WHERE m.conversation_id = ?
      AND m.sender_id != ?
      AND m.deleted_at IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM message_reads mr
        WHERE mr.message_id = m.id AND mr.user_id = ? AND mr.status = 'seen'
      )
  `);

  const summaries: ConversationSummary[] = memberships.map((row) => {
    const convId = String(row.id);
    const members = getMembersStmt.all(convId) as Array<Record<string, unknown>>;
    const mappedMembers: ConversationMemberInfo[] = members.map((m) => ({
      userId: String(m.user_id),
      name: String(m.name),
      email: String(m.email),
      role: m.role as ConversationMemberInfo['role'],
      department: String(m.department),
      avatarUrl: m.avatar_url ? String(m.avatar_url) : null,
      presence: m.presence as ConversationMemberInfo['presence'],
      customStatus: String(m.custom_status ?? ''),
      memberRole: m.member_role as ConversationMemberInfo['memberRole'],
    }));

    const otherMember =
      row.type === 'direct'
        ? mappedMembers.find((m) => m.userId !== userId) ?? mappedMembers[0] ?? null
        : null;

    const lastMsg = getLastMsgStmt.get(convId) as Record<string, unknown> | undefined;
    const unreadRow = getUnreadCountStmt.get(convId, userId, userId) as { cnt: number };

    return {
      id: convId,
      type: row.type as ConversationSummary['type'],
      name:
        row.type === 'direct'
          ? otherMember?.name ?? 'Direct Message'
          : String(row.name),
      description: String(row.description ?? ''),
      department: row.department ? String(row.department) : null,
      isPinned: Boolean(row.is_pinned),
      isMuted: Boolean(row.is_muted),
      isArchived: Boolean(row.is_archived),
      markedUnread: Boolean(row.marked_unread),
      unreadCount: Number(unreadRow?.cnt ?? 0),
      lastMessage: lastMsg
        ? {
            id: String(lastMsg.id),
            senderId: String(lastMsg.sender_id),
            senderName: String(lastMsg.sender_name),
            body: String(lastMsg.body ?? ''),
            messageType: lastMsg.message_type as MessageItem['messageType'],
            createdAt: String(lastMsg.created_at),
            deletedAt: lastMsg.deleted_at ? String(lastMsg.deleted_at) : null,
          }
        : null,
      otherMember,
      memberCount: mappedMembers.length,
      updatedAt: String(row.updated_at),
    };
  });

  return sortConversations(summaries);
}

export function hydrateMessageById(
  db: Database.Database,
  messageId: string,
  viewerUserId: string,
): MessageItem | null {
  const row = db
    .prepare(
      `
      SELECT
        m.*,
        u.name AS sender_name,
        u.role AS sender_role,
        u.department AS sender_department,
        u.avatar_url AS sender_avatar_url
      FROM messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.id = ?
    `,
    )
    .get(messageId) as Record<string, unknown> | undefined;

  if (!row) return null;
  return hydrateMessageRows(db, [row], viewerUserId)[0] ?? null;
}

export function hydrateMessageRows(
  db: Database.Database,
  rows: Array<Record<string, unknown>>,
  viewerUserId: string,
): MessageItem[] {
  if (rows.length === 0) return [];

  const getReplyStmt = db.prepare(`
    SELECT m.id, m.sender_id, u.name AS sender_name, m.body, m.message_type, m.deleted_at
    FROM messages m
    JOIN users u ON u.id = m.sender_id
    WHERE m.id = ?
  `);

  const getAttachmentsStmt = db.prepare(`
    SELECT * FROM attachments WHERE message_id = ? ORDER BY created_at ASC
  `);

  const getReactionsStmt = db.prepare(`
    SELECT emoji, user_id FROM message_reactions WHERE message_id = ? ORDER BY created_at ASC
  `);

  const getReadsStmt = db.prepare(`
    SELECT user_id, status FROM message_reads WHERE message_id = ?
  `);

  const getSavedStmt = db.prepare(`
    SELECT tag, note FROM saved_messages WHERE message_id = ? AND user_id = ? LIMIT 1
  `);

  return rows.map((row) => {
    const id = String(row.id);
    const senderId = String(row.sender_id);

    let replyTo: MessageReplyPreview | null = null;
    if (row.reply_to_id) {
      const r = getReplyStmt.get(String(row.reply_to_id)) as
        | Record<string, unknown>
        | undefined;
      if (r) {
        replyTo = {
          id: String(r.id),
          senderId: String(r.sender_id),
          senderName: String(r.sender_name),
          body: String(r.body ?? ''),
          messageType: r.message_type as MessageItem['messageType'],
          deletedAt: r.deleted_at ? String(r.deleted_at) : null,
        };
      }
    }

    const attachmentRows = getAttachmentsStmt.all(id) as Array<Record<string, unknown>>;
    const attachments: AttachmentItem[] = attachmentRows.map((a) => ({
      id: String(a.id),
      messageId: a.message_id ? String(a.message_id) : null,
      conversationId: String(a.conversation_id),
      uploaderId: String(a.uploader_id),
      originalName: String(a.original_name),
      storedName: String(a.stored_name),
      mimeType: String(a.mime_type),
      sizeBytes: Number(a.size_bytes),
      durationSec: a.duration_sec !== null ? Number(a.duration_sec) : null,
      url: `/api/uploads/${encodeURIComponent(String(a.stored_name))}`,
      createdAt: String(a.created_at),
    }));

    const reactionRows = getReactionsStmt.all(id) as Array<{
      emoji: string;
      user_id: string;
    }>;
    const reactionMap = new Map<string, string[]>();
    for (const rr of reactionRows) {
      const list = reactionMap.get(rr.emoji) ?? [];
      list.push(rr.user_id);
      reactionMap.set(rr.emoji, list);
    }
    const reactions: MessageReactionSummary[] = Array.from(reactionMap.entries()).map(
      ([emoji, userIds]) => ({
        emoji,
        count: userIds.length,
        userIds,
        reactedByMe: userIds.includes(viewerUserId),
      }),
    );

    const readRows = getReadsStmt.all(id) as Array<{
      user_id: string;
      status: 'delivered' | 'seen';
    }>;
    const seenByOthers = readRows.filter(
      (r) => r.user_id !== senderId && r.status === 'seen',
    );
    const deliveredToOthers = readRows.filter(
      (r) => r.user_id !== senderId && (r.status === 'delivered' || r.status === 'seen'),
    );

    let readStatus: MessageItem['readStatus'] = 'sent';
    if (seenByOthers.length > 0) readStatus = 'seen';
    else if (deliveredToOthers.length > 0) readStatus = 'delivered';

    let linkPreviews: LinkPreview[] = [];
    try {
      linkPreviews = JSON.parse(String(row.link_preview_json || '[]')) as LinkPreview[];
    } catch {
      linkPreviews = [];
    }

    const savedRow = getSavedStmt.get(id, viewerUserId) as
      | { tag: string; note: string }
      | undefined;

    return {
      id,
      seq: Number(row.seq),
      conversationId: String(row.conversation_id),
      senderId,
      senderName: String(row.sender_name),
      senderRole: row.sender_role as MessageItem['senderRole'],
      senderDepartment: String(row.sender_department),
      senderAvatarUrl: row.sender_avatar_url ? String(row.sender_avatar_url) : null,
      body: String(row.body ?? ''),
      messageType: row.message_type as MessageItem['messageType'],
      replyToId: row.reply_to_id ? String(row.reply_to_id) : null,
      replyTo,
      linkPreviews,
      attachments,
      reactions,
      isPinned: Boolean(row.is_pinned),
      pinnedBy: row.pinned_by ? String(row.pinned_by) : null,
      isActionItem: Boolean(row.is_action_item),
      actionCompleted: Boolean(row.action_completed),
      readStatus,
      seenByCount: seenByOthers.length,
      editedAt: row.edited_at ? String(row.edited_at) : null,
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
      isSavedByMe: Boolean(savedRow),
      savedTag: savedRow ? String(savedRow.tag) : null,
      savedNote: savedRow ? String(savedRow.note ?? '') : null,
      createdAt: String(row.created_at),
    };
  });
}

export function getMessagesCursorPage(
  db: Database.Database,
  conversationId: string,
  viewerUserId: string,
  cursorSeq?: number,
  limit: number = 35,
): { messages: MessageItem[]; nextCursor: number | null; hasMore: boolean } {
  const safeLimit = Math.min(Math.max(limit, 1), 100);
  const query = cursorSeq
    ? `
      SELECT m.*, u.name AS sender_name, u.role AS sender_role, u.department AS sender_department, u.avatar_url AS sender_avatar_url
      FROM messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ? AND m.seq < ?
      ORDER BY m.seq DESC
      LIMIT ?
    `
    : `
      SELECT m.*, u.name AS sender_name, u.role AS sender_role, u.department AS sender_department, u.avatar_url AS sender_avatar_url
      FROM messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ?
      ORDER BY m.seq DESC
      LIMIT ?
    `;

  const rows = (
    cursorSeq
      ? db.prepare(query).all(conversationId, cursorSeq, safeLimit + 1)
      : db.prepare(query).all(conversationId, safeLimit + 1)
  ) as Array<Record<string, unknown>>;

  const hasMore = rows.length > safeLimit;
  const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
  const chronological = pageRows.reverse();
  const messages = hydrateMessageRows(db, chronological, viewerUserId);
  const nextCursor = hasMore && messages.length > 0 ? messages[0].seq : null;

  return { messages, nextCursor, hasMore };
}

export function getMessagesAroundId(
  db: Database.Database,
  conversationId: string,
  viewerUserId: string,
  targetMessageId: string,
  limit: number = 40,
): { messages: MessageItem[]; nextCursor: number | null; hasMore: boolean } {
  const target = db
    .prepare('SELECT seq FROM messages WHERE id = ? AND conversation_id = ?')
    .get(targetMessageId, conversationId) as { seq: number } | undefined;

  if (!target) {
    return getMessagesCursorPage(db, conversationId, viewerUserId, undefined, limit);
  }

  const safeLimit = Math.min(Math.max(limit, 10), 100);
  const half = Math.floor(safeLimit / 2);

  const olderOrEqual = db
    .prepare(
      `
      SELECT m.*, u.name AS sender_name, u.role AS sender_role, u.department AS sender_department, u.avatar_url AS sender_avatar_url
      FROM messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ? AND m.seq <= ?
      ORDER BY m.seq DESC
      LIMIT ?
    `,
    )
    .all(conversationId, target.seq, half + 1) as Array<Record<string, unknown>>;

  const hasMore = olderOrEqual.length > half;
  const olderSlice = (hasMore ? olderOrEqual.slice(0, half) : olderOrEqual).reverse();

  const newer = db
    .prepare(
      `
      SELECT m.*, u.name AS sender_name, u.role AS sender_role, u.department AS sender_department, u.avatar_url AS sender_avatar_url
      FROM messages m
      JOIN users u ON u.id = m.sender_id
      WHERE m.conversation_id = ? AND m.seq > ?
      ORDER BY m.seq ASC
      LIMIT ?
    `,
    )
    .all(conversationId, target.seq, safeLimit - half) as Array<Record<string, unknown>>;

  const combined = [...olderSlice, ...newer];
  const messages = hydrateMessageRows(db, combined, viewerUserId);
  const nextCursor = hasMore && messages.length > 0 ? messages[0].seq : null;
  return { messages, nextCursor, hasMore };
}

export function escapeLikePattern(input: string): string {
  return input.replace(/[\\%_]/g, '\\$&');
}

export function searchWorkspace(
  db: Database.Database,
  userId: string,
  rawQuery: string,
): SearchResultsPayload {
  const q = rawQuery.trim();
  if (!q) {
    return { members: [], conversations: [], messages: [], attachments: [] };
  }
  const like = `%${escapeLikePattern(q)}%`;

  const memberRows = db
    .prepare(
      `
      SELECT * FROM users
      WHERE account_status = 'active'
        AND (
          name LIKE ? ESCAPE '\\'
          OR email LIKE ? ESCAPE '\\'
          OR department LIKE ? ESCAPE '\\'
          OR role LIKE ? ESCAPE '\\'
          OR custom_status LIKE ? ESCAPE '\\'
        )
      ORDER BY name ASC
      LIMIT 20
    `,
    )
    .all(like, like, like, like, like) as Array<Record<string, unknown>>;

  const userConversations = getUserConversations(db, userId);
  const qLower = q.toLowerCase();
  const conversations = userConversations.filter(
    (c) =>
      c.name.toLowerCase().includes(qLower) ||
      c.description.toLowerCase().includes(qLower) ||
      (c.department && c.department.toLowerCase().includes(qLower)),
  );

  const convLookup = new Map(
    userConversations.map((c) => [
      c.id,
      c.type === 'direct' ? c.name : `#${c.name}`,
    ]),
  );

  const msgRows = db
    .prepare(
      `
      SELECT m.id, m.conversation_id, c.name AS conversation_name, c.type AS conversation_type,
             u.name AS sender_name, m.body, m.created_at
      FROM messages m
      JOIN conversation_members cm ON cm.conversation_id = m.conversation_id AND cm.user_id = ?
      JOIN conversations c ON c.id = m.conversation_id
      JOIN users u ON u.id = m.sender_id
      WHERE m.deleted_at IS NULL
        AND (m.body LIKE ? ESCAPE '\\' OR m.link_preview_json LIKE ? ESCAPE '\\')
      ORDER BY m.seq DESC
      LIMIT 35
    `,
    )
    .all(userId, like, like) as Array<Record<string, unknown>>;

  const attRows = db
    .prepare(
      `
      SELECT a.*, u.name AS uploader_name
      FROM attachments a
      JOIN conversation_members cm ON cm.conversation_id = a.conversation_id AND cm.user_id = ?
      JOIN users u ON u.id = a.uploader_id
      WHERE a.original_name LIKE ? ESCAPE '\\'
      ORDER BY a.created_at DESC
      LIMIT 20
    `,
    )
    .all(userId, like) as Array<Record<string, unknown>>;

  return {
    members: memberRows.map(mapUserRow),
    conversations,
    messages: msgRows.map((r) => ({
      id: String(r.id),
      conversationId: String(r.conversation_id),
      conversationName:
        convLookup.get(String(r.conversation_id)) ?? String(r.conversation_name || 'Chat'),
      senderName: String(r.sender_name),
      body: String(r.body),
      createdAt: String(r.created_at),
    })),
    attachments: attRows.map((a) => ({
      id: String(a.id),
      messageId: a.message_id ? String(a.message_id) : null,
      conversationId: String(a.conversation_id),
      uploaderId: String(a.uploader_id),
      originalName: String(a.original_name),
      storedName: String(a.stored_name),
      mimeType: String(a.mime_type),
      sizeBytes: Number(a.size_bytes),
      durationSec: a.duration_sec !== null ? Number(a.duration_sec) : null,
      url: `/api/uploads/${encodeURIComponent(String(a.stored_name))}`,
      createdAt: String(a.created_at),
      conversationName: convLookup.get(String(a.conversation_id)) ?? 'Chat',
      uploaderName: String(a.uploader_name),
    })),
  };
}
