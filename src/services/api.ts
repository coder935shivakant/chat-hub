import type {
  AttachmentItem,
  AuthBootstrapStatus,
  AuthorizedMemberRecord,
  ContactFilterParams,
  ConversationFilterParams,
  ConversationSummary,
  FilterPresetRecord,
  FilteredContactsResponse,
  FilteredMessagesResponse,
  InviteCodeRecord,
  MemberUser,
  MessageFilterParams,
  MessageItem,
  PresenceStatus,
  SavedContactCategory,
  SavedContactRecord,
  SavedContactVisibility,
  SearchResultsPayload,
  SendOtpResponse,
  UserRole,
  VerifyOtpResponse,
} from '../types/chat';

export class ApiError extends Error {
  status: number;
  pendingApproval?: boolean;
  retryAfterSec?: number;

  constructor(
    message: string,
    status: number,
    pendingApproval?: boolean,
    retryAfterSec?: number,
  ) {
    super(message);
    this.status = status;
    this.pendingApproval = pendingApproval;
    this.retryAfterSec = retryAfterSec;
  }
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'MyBAZAARIO-Connect');
  if (token && token !== 'cookie-session') {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      typeof data.error === 'string' ? data.error : 'Request failed.',
      res.status,
      Boolean(data.pendingApproval),
      typeof data.retryAfterSec === 'number' ? data.retryAfterSec : undefined,
    );
  }
  return data as T;
}

export const api = {
  getBootstrapStatus(): Promise<AuthBootstrapStatus> {
    return requestJson('/api/auth/status');
  },

  sendOtp(payload: {
    identifier: string;
    mode?: 'auto' | 'email' | 'phone';
    countryCode?: string;
    inviteCode?: string;
  }): Promise<SendOtpResponse> {
    return requestJson('/api/auth/send-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  verifyOtp(payload: {
    identifier: string;
    otp: string;
    mode?: 'auto' | 'email' | 'phone';
    countryCode?: string;
    inviteCode?: string;
  }): Promise<VerifyOtpResponse> {
    return requestJson('/api/auth/verify-otp', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  completeOnboarding(
    token: string | null,
    payload: {
      name: string;
      department: string;
      role: UserRole;
      avatarUrl?: string | null;
    },
  ): Promise<{ user: MemberUser }> {
    return requestJson(
      '/api/auth/onboarding',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
      token,
    );
  },

  uploadAvatar(
    token: string | null,
    file: File,
  ): Promise<{ avatarUrl: string }> {
    const formData = new FormData();
    formData.append('avatar', file);
    return requestJson(
      '/api/profile/avatar',
      {
        method: 'POST',
        body: formData,
      },
      token,
    );
  },

  register(payload: {
    name: string;
    email: string;
    phone?: string;
    password: string;
    department: string;
    role: UserRole;
    inviteCode?: string;
  }): Promise<{
    token?: string;
    user: MemberUser;
    pendingApproval?: boolean;
    message?: string;
  }> {
    return requestJson('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  login(payload: {
    email: string;
    password: string;
  }): Promise<{ token: string; user: MemberUser }> {
    return requestJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getSession(): Promise<{
    authenticated: boolean;
    token?: string | null;
    user?: MemberUser;
    needsOnboarding?: boolean;
  }> {
    return requestJson('/api/auth/session');
  },

  getMe(token?: string | null): Promise<{
    token: string | null;
    user: MemberUser;
    needsOnboarding: boolean;
  }> {
    return requestJson('/api/auth/me', {}, token);
  },

  logout(): Promise<{ ok: boolean }> {
    return requestJson('/api/auth/logout', { method: 'POST' });
  },

  getMembers(token: string): Promise<{ members: MemberUser[] }> {
    return requestJson('/api/members', {}, token);
  },

  updateMyStatus(
    token: string,
    payload: { presence?: PresenceStatus; customStatus?: string },
  ): Promise<{ user: MemberUser }> {
    return requestJson(
      '/api/members/me/status',
      { method: 'PATCH', body: JSON.stringify(payload) },
      token,
    );
  },

  adminUpdateMember(
    token: string,
    memberId: string,
    payload: {
      accountStatus?: 'active' | 'pending' | 'suspended';
      role?: UserRole;
      department?: string;
    },
  ): Promise<{ member: MemberUser }> {
    return requestJson(
      `/api/admin/members/${encodeURIComponent(memberId)}/status`,
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    );
  },

  adminGetAuthorizedMembers(
    token: string,
  ): Promise<{ authorizedMembers: AuthorizedMemberRecord[] }> {
    return requestJson('/api/admin/authorized-members', {}, token);
  },

  adminAddAuthorizedMember(
    token: string,
    payload: {
      email?: string;
      phone?: string;
      name?: string;
      department: string;
      role: UserRole;
    },
  ): Promise<{ authorizedMember: AuthorizedMemberRecord }> {
    return requestJson(
      '/api/admin/authorized-members',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    );
  },

  adminSetAuthorizedMemberStatus(
    token: string,
    id: string,
    status: 'active' | 'revoked',
  ): Promise<{ ok: boolean; status: 'active' | 'revoked' }> {
    return requestJson(
      `/api/admin/authorized-members/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify({ status }) },
      token,
    );
  },

  adminGetInvites(token: string): Promise<{ invites: InviteCodeRecord[] }> {
    return requestJson('/api/admin/invites', {}, token);
  },

  adminCreateInvite(
    token: string,
    payload: { department: string; role: UserRole; maxUses: number },
  ): Promise<{ invite: InviteCodeRecord }> {
    return requestJson(
      '/api/admin/invites',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    );
  },

  getConversations(token: string): Promise<{ conversations: ConversationSummary[] }> {
    return requestJson('/api/conversations', {}, token);
  },

  createConversation(
    token: string,
    payload:
      | { type: 'direct'; peerId: string }
      | {
          type: 'group' | 'department';
          name: string;
          description?: string;
          department?: string;
          memberIds: string[];
        },
  ): Promise<{ conversation: ConversationSummary }> {
    return requestJson(
      '/api/conversations',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    );
  },

  getConversationDetails(
    token: string,
    conversationId: string,
  ): Promise<{
    members: Array<{
      userId: string;
      name: string;
      email: string;
      role: UserRole;
      department: string;
      avatarUrl: string | null;
      presence: PresenceStatus;
      customStatus: string;
      memberRole: 'owner' | 'admin' | 'member';
    }>;
    pinnedMessages: MessageItem[];
    actionItems: MessageItem[];
    attachments: Array<AttachmentItem & { uploaderName: string }>;
  }> {
    return requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/details`,
      {},
      token,
    );
  },

  addConversationMember(
    token: string,
    conversationId: string,
    memberId: string,
  ): Promise<{ ok: boolean }> {
    return requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/members`,
      { method: 'POST', body: JSON.stringify({ memberId }) },
      token,
    );
  },

  updateConversationPreferences(
    token: string,
    conversationId: string,
    prefs: Partial<{
      isPinned: boolean;
      isMuted: boolean;
      isArchived: boolean;
      markedUnread: boolean;
    }>,
  ): Promise<{ conversation: ConversationSummary }> {
    return requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/preferences`,
      { method: 'PATCH', body: JSON.stringify(prefs) },
      token,
    );
  },

  getMessages(
    token: string,
    conversationId: string,
    cursor?: number,
    limit: number = 35,
    aroundMessageId?: string,
  ): Promise<{ messages: MessageItem[]; nextCursor: number | null; hasMore: boolean }> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (cursor) params.set('cursor', String(cursor));
    if (aroundMessageId) params.set('around', aroundMessageId);
    return requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages?${params.toString()}`,
      {},
      token,
    );
  },

  sendMessage(
    token: string,
    conversationId: string,
    payload: {
      body: string;
      replyToId?: string | null;
      attachmentIds?: string[];
      messageType?: 'text' | 'file' | 'image' | 'voice';
      isActionItem?: boolean;
    },
  ): Promise<{ message: MessageItem }> {
    return requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages`,
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    );
  },

  markConversationRead(
    token: string,
    conversationId: string,
  ): Promise<{ ok: boolean; readCount: number; conversation?: ConversationSummary }> {
    return requestJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/read`,
      { method: 'POST' },
      token,
    );
  },

  editMessage(
    token: string,
    messageId: string,
    body: string,
  ): Promise<{ message: MessageItem }> {
    return requestJson(
      `/api/messages/${encodeURIComponent(messageId)}`,
      { method: 'PATCH', body: JSON.stringify({ body }) },
      token,
    );
  },

  deleteMessage(token: string, messageId: string): Promise<{ message: MessageItem }> {
    return requestJson(
      `/api/messages/${encodeURIComponent(messageId)}`,
      { method: 'DELETE' },
      token,
    );
  },

  togglePinMessage(token: string, messageId: string): Promise<{ message: MessageItem }> {
    return requestJson(
      `/api/messages/${encodeURIComponent(messageId)}/pin`,
      { method: 'POST' },
      token,
    );
  },

  toggleActionItem(
    token: string,
    messageId: string,
    toggleComplete: boolean = false,
  ): Promise<{ message: MessageItem }> {
    return requestJson(
      `/api/messages/${encodeURIComponent(messageId)}/action-item`,
      { method: 'POST', body: JSON.stringify({ toggleComplete }) },
      token,
    );
  },

  toggleReaction(
    token: string,
    messageId: string,
    emoji: string,
  ): Promise<{ message: MessageItem }> {
    return requestJson(
      `/api/messages/${encodeURIComponent(messageId)}/reactions`,
      { method: 'POST', body: JSON.stringify({ emoji }) },
      token,
    );
  },

  getActionItems(
    token: string,
  ): Promise<{ items: Array<MessageItem & { conversationName: string }> }> {
    return requestJson('/api/action-items', {}, token);
  },

  searchWorkspace(token: string, query: string): Promise<SearchResultsPayload> {
    return requestJson(
      `/api/search?q=${encodeURIComponent(query)}`,
      {},
      token,
    );
  },

  filterMessages(
    token: string,
    params: MessageFilterParams,
  ): Promise<FilteredMessagesResponse> {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.conversationId && params.conversationId !== 'all') {
      qs.set('conversationId', params.conversationId);
    }
    if (params.senderId && params.senderId !== 'all') qs.set('senderId', params.senderId);
    if (params.department && params.department !== 'all') {
      qs.set('department', params.department);
    }
    if (params.messageType && params.messageType !== 'all') {
      qs.set('messageType', params.messageType);
    }
    if (params.flag && params.flag !== 'all') qs.set('flag', params.flag);
    if (params.savedTag && params.savedTag !== 'all') qs.set('savedTag', params.savedTag);
    if (params.dateFrom) qs.set('dateFrom', params.dateFrom);
    if (params.dateTo) qs.set('dateTo', params.dateTo);
    if (params.sort) qs.set('sort', params.sort);
    if (typeof params.limit === 'number') qs.set('limit', String(params.limit));
    if (typeof params.offset === 'number') qs.set('offset', String(params.offset));

    const queryStr = qs.toString();
    return requestJson(
      `/api/filter/messages${queryStr ? `?${queryStr}` : ''}`,
      {},
      token,
    );
  },

  filterConversations(
    token: string,
    params: ConversationFilterParams,
  ): Promise<{ conversations: ConversationSummary[]; totalCount: number }> {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.view && params.view !== 'all') qs.set('view', params.view);
    if (params.department && params.department !== 'all') {
      qs.set('department', params.department);
    }
    const queryStr = qs.toString();
    return requestJson(
      `/api/filter/conversations${queryStr ? `?${queryStr}` : ''}`,
      {},
      token,
    );
  },

  getContacts(
    token: string,
    params: ContactFilterParams = {},
  ): Promise<FilteredContactsResponse> {
    const qs = new URLSearchParams();
    if (params.q) qs.set('q', params.q);
    if (params.category && params.category !== 'all') qs.set('category', params.category);
    if (params.department && params.department !== 'all') {
      qs.set('department', params.department);
    }
    if (params.favoritesOnly) qs.set('favoritesOnly', 'true');
    if (params.visibility && params.visibility !== 'all') {
      qs.set('visibility', params.visibility);
    }
    if (params.sort) qs.set('sort', params.sort);
    const queryStr = qs.toString();
    return requestJson(`/api/contacts${queryStr ? `?${queryStr}` : ''}`, {}, token);
  },

  createContact(
    token: string,
    payload: {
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
    },
  ): Promise<{ contact: SavedContactRecord }> {
    return requestJson(
      '/api/contacts',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    );
  },

  updateContact(
    token: string,
    contactId: string,
    patch: Partial<{
      fullName: string;
      phone: string;
      email: string;
      companyOrHub: string;
      department: string;
      designation: string;
      category: SavedContactCategory;
      city: string;
      notes: string;
      isFavorite: boolean;
      visibility: SavedContactVisibility;
    }>,
  ): Promise<{ contact: SavedContactRecord }> {
    return requestJson(
      `/api/contacts/${encodeURIComponent(contactId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
      token,
    );
  },

  deleteContact(token: string, contactId: string): Promise<{ ok: boolean; id: string }> {
    return requestJson(
      `/api/contacts/${encodeURIComponent(contactId)}`,
      { method: 'DELETE' },
      token,
    );
  },

  saveMessage(
    token: string,
    messageId: string,
    payload: { tag?: string; note?: string; toggle?: boolean } = {},
  ): Promise<{ saved: boolean; message: MessageItem }> {
    return requestJson(
      `/api/messages/${encodeURIComponent(messageId)}/save`,
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    );
  },

  unsaveMessage(
    token: string,
    messageId: string,
  ): Promise<{ saved: boolean; message: MessageItem | null }> {
    return requestJson(
      `/api/messages/${encodeURIComponent(messageId)}/save`,
      { method: 'DELETE' },
      token,
    );
  },

  getFilterPresets(token: string): Promise<{ presets: FilterPresetRecord[] }> {
    return requestJson('/api/filter/presets', {}, token);
  },

  createFilterPreset(
    token: string,
    payload: {
      name: string;
      scope: 'messages' | 'contacts' | 'chats';
      filters: Record<string, unknown>;
    },
  ): Promise<{ preset: FilterPresetRecord }> {
    return requestJson(
      '/api/filter/presets',
      { method: 'POST', body: JSON.stringify(payload) },
      token,
    );
  },

  deleteFilterPreset(token: string, presetId: string): Promise<{ ok: boolean }> {
    return requestJson(
      `/api/filter/presets/${encodeURIComponent(presetId)}`,
      { method: 'DELETE' },
      token,
    );
  },
};

export function uploadAttachmentWithProgress(
  token: string,
  conversationId: string,
  file: Blob,
  filename: string,
  onProgress: (percent: number) => void,
  durationSec?: number,
): Promise<AttachmentItem> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/uploads', true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('X-Requested-With', 'MyBAZAARIO-Connect');
    if (token && token !== 'cookie-session') {
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        onProgress(Math.round((evt.loaded / evt.total) * 100));
      }
    };

    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || '{}') as {
          attachment?: AttachmentItem;
          error?: string;
        };
        if (xhr.status >= 200 && xhr.status < 300 && data.attachment) {
          resolve(data.attachment);
        } else {
          reject(new Error(data.error || 'Upload failed'));
        }
      } catch {
        reject(new Error('Invalid upload response'));
      }
    };

    xhr.onerror = () => reject(new Error('Network error during upload'));

    const formData = new FormData();
    formData.append('conversationId', conversationId);
    if (typeof durationSec === 'number') {
      formData.append('durationSec', String(durationSec));
    }
    formData.append('file', file, filename);
    xhr.send(formData);
  });
}

export async function fetchProtectedBlobUrl(
  url: string,
  token: string,
): Promise<string> {
  const headers: Record<string, string> = {};
  if (token && token !== 'cookie-session') {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, {
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    throw new Error('Failed to load protected media');
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}
