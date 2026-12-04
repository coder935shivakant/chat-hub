export type UserRole =
  | 'Admin'
  | 'Developer'
  | 'Operations'
  | 'Merchant Ops'
  | 'Support'
  | 'Leadership';

export type DepartmentName =
  | 'Tech / Development'
  | 'Operations'
  | 'Sales & Merchant Ops'
  | 'Customer Support'
  | 'Leadership';

export type PresenceStatus = 'online' | 'away' | 'busy' | 'offline';
export type AccountStatus = 'active' | 'pending' | 'suspended';
export type ConversationType = 'direct' | 'group' | 'department';
export type MessageType = 'text' | 'file' | 'image' | 'voice' | 'system';

export interface MemberUser {
  id: string;
  name: string;
  email: string;
  phone?: string | null;
  role: UserRole;
  department: DepartmentName | string;
  avatarUrl: string | null;
  presence: PresenceStatus;
  customStatus: string;
  accountStatus: AccountStatus;
  onboardingCompleted: boolean;
  lastSeenAt: string;
  createdAt: string;
}

export interface AttachmentItem {
  id: string;
  messageId: string | null;
  conversationId: string;
  uploaderId: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number | null;
  url: string;
  createdAt: string;
}

export interface LinkPreview {
  url: string;
  hostname: string;
  title: string;
  snippet: string;
}

export interface MessageReactionSummary {
  emoji: string;
  count: number;
  userIds: string[];
  reactedByMe: boolean;
}

export interface MessageReplyPreview {
  id: string;
  senderId: string;
  senderName: string;
  body: string;
  messageType: MessageType;
  deletedAt: string | null;
}

export interface MessageItem {
  id: string;
  seq: number;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  senderDepartment: string;
  senderAvatarUrl: string | null;
  body: string;
  messageType: MessageType;
  replyToId: string | null;
  replyTo: MessageReplyPreview | null;
  linkPreviews: LinkPreview[];
  attachments: AttachmentItem[];
  reactions: MessageReactionSummary[];
  isPinned: boolean;
  pinnedBy: string | null;
  isActionItem: boolean;
  actionCompleted: boolean;
  readStatus: 'sent' | 'delivered' | 'seen';
  seenByCount: number;
  editedAt: string | null;
  deletedAt: string | null;
  isSavedByMe?: boolean;
  savedTag?: string | null;
  savedNote?: string | null;
  createdAt: string;
}

export interface ConversationMemberInfo {
  userId: string;
  name: string;
  email: string;
  role: UserRole;
  department: string;
  avatarUrl: string | null;
  presence: PresenceStatus;
  customStatus: string;
  memberRole: 'owner' | 'admin' | 'member';
}

export interface ConversationSummary {
  id: string;
  type: ConversationType;
  name: string;
  description: string;
  department: string | null;
  isPinned: boolean;
  isMuted: boolean;
  isArchived: boolean;
  markedUnread: boolean;
  unreadCount: number;
  lastMessage: {
    id: string;
    senderId: string;
    senderName: string;
    body: string;
    messageType: MessageType;
    createdAt: string;
    deletedAt: string | null;
  } | null;
  otherMember: ConversationMemberInfo | null;
  memberCount: number;
  updatedAt: string;
}

export interface InviteCodeRecord {
  code: string;
  department: string;
  role: UserRole;
  createdBy: string | null;
  maxUses: number;
  usesCount: number;
  expiresAt: string | null;
  createdAt: string;
}

export interface AuthBootstrapStatus {
  hasClaimedAdmin: boolean;
  allowedDomain: string;
  inviteEnvConfigured: boolean;
}

export interface AuthorizedMemberRecord {
  id: string;
  email: string | null;
  phone: string | null;
  name: string;
  role: UserRole;
  department: string;
  status: 'active' | 'revoked';
  addedBy: string | null;
  createdAt: string;
}

export type OtpChannel = 'email' | 'phone';

export interface SendOtpResponse {
  ok: boolean;
  channel: OtpChannel;
  normalizedIdentifier: string;
  maskedIdentifier: string;
  expiresInSec: number;
  retryAfterSec: number;
  liveDelivered?: boolean;
  devConsoleLogged?: boolean;
  devOtpCode?: string;
}

export interface VerifyOtpResponse {
  token: string;
  user: MemberUser;
  needsOnboarding: boolean;
}

export interface SearchResultsPayload {
  members: MemberUser[];
  conversations: ConversationSummary[];
  messages: Array<{
    id: string;
    conversationId: string;
    conversationName: string;
    senderName: string;
    body: string;
    createdAt: string;
  }>;
  attachments: Array<AttachmentItem & { conversationName: string; uploaderName: string }>;
}

export type SavedContactCategory =
  | 'team'
  | 'merchant'
  | 'vendor'
  | 'support'
  | 'leadership';

export type SavedContactVisibility = 'private' | 'team';

export interface SavedContactRecord {
  id: string;
  ownerId: string;
  ownerName?: string;
  linkedUserId: string | null;
  linkedUserPresence?: PresenceStatus | null;
  linkedUserAvatarUrl?: string | null;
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
  createdAt: string;
  updatedAt: string;
}

export type MessageFilterType = 'all' | 'text' | 'image' | 'file' | 'voice';
export type MessageFilterFlag =
  | 'all'
  | 'saved'
  | 'pinned'
  | 'action_open'
  | 'action_done'
  | 'has_links'
  | 'has_attachments';

export interface MessageFilterParams {
  q?: string;
  conversationId?: string;
  senderId?: string;
  department?: string;
  messageType?: MessageFilterType;
  flag?: MessageFilterFlag;
  savedTag?: string;
  dateFrom?: string;
  dateTo?: string;
  sort?: 'newest' | 'oldest';
  limit?: number;
  offset?: number;
}

export interface FilteredMessageRecord extends MessageItem {
  conversationName: string;
  conversationType: ConversationType;
}

export interface FilteredMessagesResponse {
  messages: FilteredMessageRecord[];
  totalCount: number;
  hasMore: boolean;
}

export interface ContactFilterParams {
  q?: string;
  category?: 'all' | SavedContactCategory;
  department?: string;
  favoritesOnly?: boolean;
  visibility?: 'all' | SavedContactVisibility;
  sort?: 'favorites_first' | 'name_asc' | 'recent';
}

export interface FilteredContactsResponse {
  contacts: SavedContactRecord[];
  totalCount: number;
}

export interface ConversationFilterParams {
  q?: string;
  view?: 'all' | 'unread' | 'channels' | 'direct' | 'archived' | 'pinned' | 'muted' | 'has_files';
  department?: string;
}

export interface FilterPresetRecord {
  id: string;
  userId: string;
  name: string;
  scope: 'messages' | 'contacts' | 'chats';
  filters: Record<string, unknown>;
  createdAt: string;
}
