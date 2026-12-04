import { useEffect, useState } from 'react';
import {
  Archive,
  BellOff,
  BookmarkPlus,
  CheckSquare,
  Download,
  FileText,
  Mic,
  Pin,
  Square,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AttachmentItem,
  ConversationSummary,
  MemberUser,
  MessageItem,
  PresenceStatus,
  UserRole,
} from '../types/chat';
import { api, fetchProtectedBlobUrl } from '../services/api';
import { formatDuration, formatFileSize, formatMessageTime } from '../utils/chatLogic';
import { Avatar } from './Avatar';

interface InfoDrawerProps {
  token: string;
  conversation: ConversationSummary;
  allMembers: MemberUser[];
  refreshSignal: number;
  onClose: () => void;
  onUpdatePrefs: (
    conversationId: string,
    prefs: Partial<{
      isPinned: boolean;
      isMuted: boolean;
      isArchived: boolean;
      markedUnread: boolean;
    }>,
  ) => void;
  onJumpToMessage: (messageId: string) => void;
  onToggleActionItem: (messageId: string, toggleComplete?: boolean) => void;
  onStartDirectChat: (memberId: string) => void;
  onSaveAsContact?: (member: {
    userId: string;
    name: string;
    email: string;
    role: UserRole;
    department: string;
  }) => void;
  onToast: (text: string) => void;
}

type DrawerTab = 'members' | 'pinned' | 'actions' | 'files';

export function InfoDrawer({
  token,
  conversation,
  allMembers,
  refreshSignal,
  onClose,
  onUpdatePrefs,
  onJumpToMessage,
  onToggleActionItem,
  onStartDirectChat,
  onSaveAsContact,
  onToast,
}: InfoDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>('members');
  const [loading, setLoading] = useState(true);
  const [members, setMembers] = useState<
    Array<{
      userId: string;
      name: string;
      email: string;
      role: UserRole;
      department: string;
      avatarUrl: string | null;
      presence: PresenceStatus;
      customStatus: string;
      memberRole: 'owner' | 'admin' | 'member';
    }>
  >([]);
  const [pinnedMessages, setPinnedMessages] = useState<MessageItem[]>([]);
  const [actionItems, setActionItems] = useState<MessageItem[]>([]);
  const [attachments, setAttachments] = useState<
    Array<AttachmentItem & { uploaderName: string }>
  >([]);
  const [selectedAddId, setSelectedAddId] = useState('');

  const loadDetails = async () => {
    setLoading(true);
    try {
      const data = await api.getConversationDetails(token, conversation.id);
      setMembers(data.members);
      setPinnedMessages(data.pinnedMessages);
      setActionItems(data.actionItems);
      setAttachments(data.attachments);
    } catch {
      // Keep previous state on transient failure
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDetails();
  }, [conversation.id, token, refreshSignal]);

  const memberIdsSet = new Set(members.map((m) => m.userId));
  const addableMembers = allMembers.filter(
    (m) => m.accountStatus === 'active' && !memberIdsSet.has(m.id),
  );

  const handleAddMember = async () => {
    if (!selectedAddId) return;
    try {
      await api.addConversationMember(token, conversation.id, selectedAddId);
      setSelectedAddId('');
      onToast('Member added to channel.');
      await loadDetails();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to add member');
    }
  };

  const handleDownload = async (att: AttachmentItem) => {
    try {
      const url = await fetchProtectedBlobUrl(att.url, token);
      const a = document.createElement('a');
      a.href = url;
      a.download = att.originalName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      onToast('Download failed.');
    }
  };

  return (
    <aside className="fixed inset-0 z-40 lg:static lg:inset-auto lg:w-[320px] xl:w-[340px] shrink-0 h-full bg-white dark:bg-[#111B21] border-l border-slate-200 dark:border-slate-800 flex flex-col">
      <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
          {conversation.type === 'direct' ? 'Contact Info' : 'Channel Info'}
        </h3>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close info panel"
          className="min-h-[36px] min-w-[36px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex items-center gap-3">
          <Avatar
            name={conversation.name}
            avatarUrl={conversation.otherMember?.avatarUrl}
            presence={conversation.otherMember?.presence}
            isChannel={conversation.type !== 'direct'}
            isDepartment={conversation.type === 'department'}
            size="lg"
          />
          <div className="min-w-0">
            <p className="text-base font-bold text-slate-900 dark:text-white truncate">
              {conversation.type === 'direct'
                ? conversation.name
                : `#${conversation.name}`}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {conversation.type === 'direct' && conversation.otherMember
                ? `${conversation.otherMember.role} · ${conversation.otherMember.department}`
                : `${members.length} members`}
            </p>
          </div>
        </div>

        {conversation.description && (
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {conversation.description}
          </p>
        )}

        <div className="grid grid-cols-3 gap-2 pt-1">
          <button
            type="button"
            onClick={() =>
              onUpdatePrefs(conversation.id, { isPinned: !conversation.isPinned })
            }
            className={`min-h-[36px] px-2 py-1.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-1 transition-colors ${
              conversation.isPinned
                ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Pin className="w-3.5 h-3.5" />
            <span>{conversation.isPinned ? 'Pinned' : 'Pin'}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdatePrefs(conversation.id, { isMuted: !conversation.isMuted })
            }
            className={`min-h-[36px] px-2 py-1.5 rounded-xl border text-xs font-medium flex items-center justify-center gap-1 transition-colors ${
              conversation.isMuted
                ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <BellOff className="w-3.5 h-3.5" />
            <span>{conversation.isMuted ? 'Muted' : 'Mute'}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onUpdatePrefs(conversation.id, { isArchived: !conversation.isArchived })
            }
            className="min-h-[36px] px-2 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1 transition-colors"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>{conversation.isArchived ? 'Restore' : 'Archive'}</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 bg-slate-50 dark:bg-[#0E171C]">
        {(
          [
            { id: 'members', label: 'Members' },
            { id: 'pinned', label: `Pins (${pinnedMessages.length})` },
            { id: 'actions', label: `Actions (${actionItems.length})` },
            { id: 'files', label: `Files (${attachments.length})` },
          ] as Array<{ id: DrawerTab; label: string }>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`flex-1 min-h-[32px] px-2 py-1 rounded-lg text-[11px] font-semibold transition-colors whitespace-nowrap ${
              tab === t.id
                ? 'bg-white dark:bg-[#18242B] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto chat-scroll p-4 space-y-3">
        {loading ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">Loading details...</p>
        ) : tab === 'members' ? (
          <div className="space-y-3">
            {conversation.type !== 'direct' && addableMembers.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  aria-label="Select team member to add"
                  value={selectedAddId}
                  onChange={(e) => setSelectedAddId(e.target.value)}
                  className="flex-1 min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Add member to channel...</option>
                  {addableMembers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.department})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddMember}
                  disabled={!selectedAddId}
                  aria-label="Add selected member"
                  className="min-h-[38px] px-3 rounded-xl bg-emerald-700 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <ul className="space-y-2">
              {members.map((m) => (
                <li
                  key={m.userId}
                  className="flex items-center justify-between gap-2.5 p-2 rounded-xl hover:bg-slate-50 dark:hover:bg-[#18242B]"
                >
                  <button
                    type="button"
                    onClick={() => onStartDirectChat(m.userId)}
                    className="flex items-center gap-2.5 min-w-0 text-left flex-1"
                  >
                    <Avatar
                      name={m.name}
                      avatarUrl={m.avatarUrl}
                      presence={m.presence}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {m.name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {m.role} · {m.customStatus || m.department}
                      </p>
                    </div>
                  </button>
                  {onSaveAsContact && (
                    <button
                      type="button"
                      onClick={() => onSaveAsContact(m)}
                      aria-label={`Save ${m.name} to contacts`}
                      title="Save to Contacts"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-emerald-700 dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                    >
                      <BookmarkPlus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : tab === 'pinned' ? (
          pinnedMessages.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No pinned messages in this conversation yet.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {pinnedMessages.map((pm) => (
                <li key={pm.id}>
                  <button
                    type="button"
                    onClick={() => onJumpToMessage(pm.id)}
                    className="w-full text-left p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-emerald-500/60 bg-slate-50 dark:bg-[#18242B] space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {pm.senderName}
                      </span>
                      <span className="font-mono">{formatMessageTime(pm.createdAt)}</span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-3">
                      {pm.body || 'Pinned attachment'}
                    </p>
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : tab === 'actions' ? (
          actionItems.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Mark important decisions as Action Items from any message to track them here.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {actionItems.map((item) => (
                <li
                  key={item.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#18242B] space-y-1.5"
                >
                  <div className="flex items-start gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onToggleActionItem(item.id, true);
                        void loadDetails();
                      }}
                      aria-label="Toggle action item completion"
                      className="mt-0.5 text-emerald-700 dark:text-emerald-400 shrink-0"
                    >
                      {item.actionCompleted ? (
                        <CheckSquare className="w-4 h-4" />
                      ) : (
                        <Square className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onJumpToMessage(item.id)}
                      className="text-left flex-1 min-w-0"
                    >
                      <p
                        className={`text-xs ${
                          item.actionCompleted
                            ? 'line-through text-slate-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {item.body || 'Attachment task'}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                        {item.senderName} · {formatMessageTime(item.createdAt)}
                      </p>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )
        ) : attachments.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No shared files or media in this conversation yet.
          </p>
        ) : (
          <ul className="space-y-2">
            {attachments.map((att) => (
              <li
                key={att.id}
                className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#18242B] flex items-center justify-between gap-2"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  {att.mimeType.startsWith('audio/') ? (
                    <Mic className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <FileText className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {att.originalName}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate font-mono tabular-nums">
                      {att.uploaderName} · {formatFileSize(att.sizeBytes)}
                      {att.durationSec ? ` · ${formatDuration(att.durationSec)}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleDownload(att)}
                  aria-label={`Download ${att.originalName}`}
                  className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
