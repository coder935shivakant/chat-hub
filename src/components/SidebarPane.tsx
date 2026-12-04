import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  BellOff,
  FileText,
  Filter,
  MessageSquarePlus,
  MoreVertical,
  Pin,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  ConversationSummary,
  MemberUser,
  SearchResultsPayload,
} from '../types/chat';
import { api } from '../services/api';
import {
  formatDateSeparator,
  formatFileSize,
  formatMessageTime,
  splitSearchHighlight,
} from '../utils/chatLogic';
import { Avatar } from './Avatar';

export type ConversationFilter =
  | 'all'
  | 'unread'
  | 'channels'
  | 'direct'
  | 'archived'
  | 'pinned'
  | 'muted'
  | 'has_files';
type SearchScope = 'all' | 'messages' | 'chats' | 'people' | 'files';

interface SidebarPaneProps {
  token: string;
  currentUser: MemberUser;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  typingMap: Record<string, string[]>;
  onSelectConversation: (conversationId: string, jumpToMessageId?: string) => void;
  onStartDirectChat: (memberId: string) => void;
  onOpenNewChatModal: () => void;
  onOpenFilterExplorer?: (tab?: 'messages' | 'contacts' | 'saved') => void;
  onUpdatePrefs: (
    conversationId: string,
    prefs: Partial<{
      isPinned: boolean;
      isMuted: boolean;
      isArchived: boolean;
      markedUnread: boolean;
    }>,
  ) => void;
}

const FILTER_TABS: Array<{ id: ConversationFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'unread', label: 'Unread' },
  { id: 'channels', label: 'Channels' },
  { id: 'direct', label: 'Direct' },
  { id: 'archived', label: 'Archived' },
];

const EXTRA_CONVERSATION_FILTERS: Array<{ id: ConversationFilter; label: string }> = [
  { id: 'pinned', label: 'Pinned' },
  { id: 'muted', label: 'Muted' },
  { id: 'has_files', label: 'Has Files' },
];

const DEPARTMENTS = [
  'Tech / Development',
  'Operations',
  'Sales & Merchant Ops',
  'Customer Support',
  'Leadership',
];

export function SidebarPane({
  token,
  currentUser,
  conversations,
  activeConversationId,
  typingMap,
  onSelectConversation,
  onStartDirectChat,
  onOpenNewChatModal,
  onOpenFilterExplorer,
  onUpdatePrefs,
}: SidebarPaneProps) {
  const [filter, setFilter] = useState<ConversationFilter>('all');
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [serverFilteredConvs, setServerFilteredConvs] = useState<ConversationSummary[] | null>(
    null,
  );
  const [loadingFilter, setLoadingFilter] = useState(false);
  const [searchScope, setSearchScope] = useState<SearchScope>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResultsPayload | null>(null);
  const [searching, setSearching] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const searchSeqRef = useRef(0);
  const filterSeqRef = useRef(0);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, []);

  useEffect(() => {
    if (!openMenuId) return;
    const handleOutside = () => setOpenMenuId(null);
    window.addEventListener('click', handleOutside);
    return () => window.removeEventListener('click', handleOutside);
  }, [openMenuId]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      searchSeqRef.current += 1;
      setSearchResults(null);
      setSearching(false);
      setSearchScope('all');
      return;
    }
    const seq = ++searchSeqRef.current;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.searchWorkspace(token, trimmed);
        if (searchSeqRef.current === seq) {
          setSearchResults(res);
        }
      } catch {
        if (searchSeqRef.current === seq) {
          setSearchResults(null);
        }
      } finally {
        if (searchSeqRef.current === seq) {
          setSearching(false);
        }
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [searchQuery, token]);

  const usesServerFilter =
    deptFilter !== 'all' ||
    filter === 'pinned' ||
    filter === 'muted' ||
    filter === 'has_files';

  useEffect(() => {
    if (!usesServerFilter && !filterPanelOpen) {
      setServerFilteredConvs(null);
      setLoadingFilter(false);
      return;
    }
    const seq = ++filterSeqRef.current;
    setLoadingFilter(true);
    api
      .filterConversations(token, {
        view: filter,
        department: deptFilter,
      })
      .then((res) => {
        if (filterSeqRef.current === seq) {
          setServerFilteredConvs(res.conversations);
        }
      })
      .catch(() => {
        if (filterSeqRef.current === seq) {
          setServerFilteredConvs(null);
        }
      })
      .finally(() => {
        if (filterSeqRef.current === seq) {
          setLoadingFilter(false);
        }
      });
  }, [token, filter, deptFilter, filterPanelOpen, usesServerFilter, conversations]);

  const localFilteredConversations = conversations.filter((conv) => {
    if (deptFilter !== 'all' && conv.department !== deptFilter) return false;
    if (filter === 'archived') return conv.isArchived;
    if (conv.isArchived) return false;
    if (filter === 'unread') return conv.unreadCount > 0 || conv.markedUnread;
    if (filter === 'channels') return conv.type !== 'direct';
    if (filter === 'direct') return conv.type === 'direct';
    if (filter === 'pinned') return conv.isPinned;
    if (filter === 'muted') return conv.isMuted;
    return true;
  });

  const filteredConversations =
    usesServerFilter || filterPanelOpen
      ? (serverFilteredConvs ?? localFilteredConversations)
      : localFilteredConversations;

  const isSearching = searchQuery.trim().length > 0;

  return (
    <aside className="w-full md:w-[330px] lg:w-[356px] shrink-0 h-full flex flex-col bg-white dark:bg-[#111B21] border-r border-slate-200 dark:border-slate-800">
      <div className="px-4 pt-3.5 pb-3 border-b border-slate-200 dark:border-slate-800 space-y-3">
        <div className="relative">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={searchInputRef}
            type="search"
            aria-label="Global search across chat history, messages, channels, and members"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && searchQuery) {
                e.preventDefault();
                setSearchQuery('');
              }
            }}
            placeholder="Search chat history & messages..."
            className="w-full min-h-[40px] pl-9 pr-11 py-2 rounded-xl bg-slate-100 dark:bg-[#18242B] border border-transparent focus:border-emerald-600 focus:bg-white dark:focus:bg-[#111B21] text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none transition-colors [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear global search"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono text-slate-400 bg-white/80 dark:bg-[#111B21] border border-slate-200 dark:border-slate-700 rounded-md absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none">
              ⌘K
            </kbd>
          )}
        </div>

        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-white truncate">
              Chats & Channels
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {currentUser.department} · {currentUser.role}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setFilterPanelOpen((v) => !v)}
              aria-label="Toggle chat filters"
              aria-expanded={filterPanelOpen}
              title="Filter chats by department, pinned, muted, or shared files"
              className={`min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center border transition-colors ${
                filterPanelOpen || usesServerFilter
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-emerald-700 dark:text-emerald-300'
                  : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onOpenNewChatModal}
              aria-label="New chat or channel"
              className="min-h-[40px] min-w-[40px] px-3 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
            >
              <MessageSquarePlus className="w-4 h-4" />
              <span>New</span>
            </button>
          </div>
        </div>

        {isSearching ? (
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-[#18242B] p-1 rounded-xl overflow-x-auto">
            {(
              [
                { id: 'all', label: 'All' },
                {
                  id: 'messages',
                  label: `Messages${searchResults ? ` (${searchResults.messages.length})` : ''}`,
                },
                { id: 'chats', label: 'Chats' },
                { id: 'people', label: 'People' },
                { id: 'files', label: 'Files' },
              ] as Array<{ id: SearchScope; label: string }>
            ).map((scope) => (
              <button
                key={scope.id}
                type="button"
                onClick={() => setSearchScope(scope.id)}
                className={`flex-1 min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  searchScope === scope.id
                    ? 'bg-white dark:bg-[#111B21] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {scope.label}
              </button>
            ))}
          </div>
        ) : (
          <>
            <div className="flex items-center gap-1 bg-slate-100 dark:bg-[#18242B] p-1 rounded-xl overflow-x-auto">
              {FILTER_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`flex-1 min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    filter === tab.id
                      ? 'bg-white dark:bg-[#111B21] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {filterPanelOpen && (
              <div
                data-testid="sidebar-filter-panel"
                className="p-2.5 rounded-xl bg-slate-50 dark:bg-[#18242B] border border-slate-200 dark:border-slate-700/80 space-y-2"
              >
                <div className="flex items-center gap-1">
                  {EXTRA_CONVERSATION_FILTERS.map((extra) => (
                    <button
                      key={extra.id}
                      type="button"
                      onClick={() =>
                        setFilter((prev) => (prev === extra.id ? 'all' : extra.id))
                      }
                      className={`flex-1 min-h-[30px] px-2 py-1 rounded-lg text-[11px] font-medium transition-colors whitespace-nowrap ${
                        filter === extra.id
                          ? 'bg-emerald-700 text-white'
                          : 'bg-white dark:bg-[#111B21] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:border-emerald-500/60'
                      }`}
                    >
                      {extra.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <select
                    aria-label="Filter conversations by department"
                    value={deptFilter}
                    onChange={(e) => setDeptFilter(e.target.value)}
                    className="flex-1 min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111B21] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="all">All departments</option>
                    {DEPARTMENTS.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>
                  {usesServerFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setFilter('all');
                        setDeptFilter('all');
                      }}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111B21] text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                    >
                      Reset
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {loadingFilter
                      ? 'Filtering...'
                      : `${filteredConversations.length} matching`}
                  </span>
                  {onOpenFilterExplorer && (
                    <button
                      type="button"
                      onClick={() => onOpenFilterExplorer('messages')}
                      className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                    >
                      <Filter className="w-3 h-3" />
                      <span>Filter Messages & Contacts</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <div className="flex-1 overflow-y-auto chat-scroll">
        {isSearching ? (
          <div className="p-3 space-y-4">
            {searching && (
              <p className="text-xs text-slate-500 dark:text-slate-400 px-2">
                Searching all conversations...
              </p>
            )}

            {searchResults &&
              searchResults.members.length === 0 &&
              searchResults.conversations.length === 0 &&
              searchResults.messages.length === 0 &&
              searchResults.attachments.length === 0 && (
                <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  No chat history, channels, members, or files matched "{searchQuery}".
                </div>
              )}

            {searchResults &&
              (searchScope === 'all' || searchScope === 'messages') &&
              searchResults.messages.length > 0 && (
                <div className="space-y-1">
                  <p className="px-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Chat History & Messages ({searchResults.messages.length})
                  </p>
                  {searchResults.messages.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        onSelectConversation(m.conversationId, m.id);
                        setSearchQuery('');
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-[#18242B] space-y-1 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                          {m.conversationName} · {m.senderName}
                        </span>
                        <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                          {formatDateSeparator(m.createdAt)} · {formatMessageTime(m.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-700 dark:text-slate-300 line-clamp-2 leading-relaxed">
                        {splitSearchHighlight(m.body, searchQuery).map((seg, i) =>
                          seg.match ? (
                            <mark
                              key={i}
                              className="bg-emerald-200/80 dark:bg-emerald-800/70 text-slate-900 dark:text-white rounded px-0.5 font-medium"
                            >
                              {seg.text}
                            </mark>
                          ) : (
                            <span key={i}>{seg.text}</span>
                          ),
                        )}
                      </p>
                    </button>
                  ))}
                </div>
              )}

            {searchResults &&
              searchScope === 'messages' &&
              searchResults.messages.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No messages matched "{searchQuery}".
                </div>
              )}

            {searchResults &&
              (searchScope === 'all' || searchScope === 'chats') &&
              searchResults.conversations.length > 0 && (
                <div className="space-y-1">
                  <p className="px-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Channels & Chats ({searchResults.conversations.length})
                  </p>
                  {searchResults.conversations.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        onSelectConversation(c.id);
                        setSearchQuery('');
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-[#18242B] flex items-center gap-3"
                    >
                      <Avatar
                        name={c.name}
                        avatarUrl={c.otherMember?.avatarUrl}
                        isChannel={c.type !== 'direct'}
                        isDepartment={c.type === 'department'}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {c.type === 'direct' ? c.name : `#${c.name}`}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {c.department || `${c.memberCount} members`}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}

            {searchResults &&
              (searchScope === 'all' || searchScope === 'people') &&
              searchResults.members.length > 0 && (
                <div className="space-y-1">
                  <p className="px-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Team Members ({searchResults.members.length})
                  </p>
                  {searchResults.members.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        onStartDirectChat(m.id);
                        setSearchQuery('');
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-[#18242B] flex items-center gap-3"
                    >
                      <Avatar
                        name={m.name}
                        avatarUrl={m.avatarUrl}
                        presence={m.presence}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {m.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {m.role} · {m.department}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}

            {searchResults &&
              (searchScope === 'all' || searchScope === 'files') &&
              searchResults.attachments.length > 0 && (
                <div className="space-y-1">
                  <p className="px-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Shared Files ({searchResults.attachments.length})
                  </p>
                  {searchResults.attachments.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => {
                        onSelectConversation(a.conversationId, a.messageId || undefined);
                        setSearchQuery('');
                      }}
                      className="w-full text-left px-3 py-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-[#18242B] flex items-center gap-3"
                    >
                      <FileText className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {a.originalName}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {a.conversationName} · {formatFileSize(a.sizeBytes)}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
          </div>
        ) : filteredConversations.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No conversations in this view
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Start a direct thread or create a new department channel.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {filteredConversations.map((conv) => {
              const isActive = conv.id === activeConversationId;
              const typingNames = typingMap[conv.id] ?? [];
              const unreadTotal = conv.unreadCount > 0 ? conv.unreadCount : conv.markedUnread ? 1 : 0;

              let previewText = 'No messages yet';
              if (typingNames.length > 0) {
                previewText = `${typingNames.join(', ')} is typing...`;
              } else if (conv.lastMessage) {
                if (conv.lastMessage.deletedAt) {
                  previewText = 'Message deleted';
                } else if (conv.lastMessage.messageType === 'voice') {
                  previewText = `${conv.lastMessage.senderName.split(' ')[0]}: Voice note`;
                } else if (
                  !conv.lastMessage.body &&
                  (conv.lastMessage.messageType === 'file' ||
                    conv.lastMessage.messageType === 'image')
                ) {
                  previewText = `${conv.lastMessage.senderName.split(' ')[0]}: Shared an attachment`;
                } else {
                  const prefix =
                    conv.type !== 'direct'
                      ? `${conv.lastMessage.senderName.split(' ')[0]}: `
                      : '';
                  previewText = `${prefix}${conv.lastMessage.body}`;
                }
              }

              return (
                <li key={conv.id} className="relative group">
                  <div
                    className={`flex items-center gap-3 px-4 py-3 transition-colors ${
                      isActive
                        ? 'bg-emerald-50/80 dark:bg-[#1D2D35]'
                        : 'hover:bg-slate-50 dark:hover:bg-[#18242B]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => onSelectConversation(conv.id)}
                      className="flex-1 min-w-0 flex items-center gap-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded-lg"
                    >
                      <Avatar
                        name={conv.name}
                        avatarUrl={conv.otherMember?.avatarUrl}
                        presence={conv.otherMember?.presence}
                        isChannel={conv.type !== 'direct'}
                        isDepartment={conv.type === 'department'}
                        size="md"
                      />

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {conv.type === 'direct' ? conv.name : `#${conv.name}`}
                          </span>
                          <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                            {formatMessageTime(
                              conv.lastMessage?.createdAt ?? conv.updatedAt,
                            )}
                          </span>
                        </div>

                        <div className="flex items-center justify-between gap-2 mt-0.5">
                          <span
                            className={`text-xs truncate ${
                              typingNames.length > 0
                                ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {previewText}
                          </span>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {conv.isPinned && (
                              <Pin
                                className="w-3 h-3 text-slate-400"
                                aria-label="Pinned chat"
                              />
                            )}
                            {conv.isMuted && (
                              <BellOff
                                className="w-3 h-3 text-slate-400"
                                aria-label="Muted notifications"
                              />
                            )}
                            {unreadTotal > 0 && (
                              <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-emerald-700 text-white text-[11px] font-mono font-semibold tabular-nums flex items-center justify-center">
                                {conv.unreadCount > 0 ? conv.unreadCount : '•'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setOpenMenuId(openMenuId === conv.id ? null : conv.id);
                      }}
                      aria-label={`Options for ${conv.name}`}
                      className="min-h-[36px] min-w-[32px] rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-700/60 opacity-100 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100 transition-opacity"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                  </div>

                  {openMenuId === conv.id && (
                    <div
                      role="menu"
                      className="absolute right-3 top-12 z-30 w-44 rounded-xl bg-white dark:bg-[#18242B] border border-slate-200 dark:border-slate-700 shadow-lg py-1 text-xs"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onUpdatePrefs(conv.id, { isPinned: !conv.isPinned });
                          setOpenMenuId(null);
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-700 dark:text-slate-200"
                      >
                        <Pin className="w-3.5 h-3.5" />
                        <span>{conv.isPinned ? 'Unpin chat' : 'Pin chat'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdatePrefs(conv.id, { isMuted: !conv.isMuted });
                          setOpenMenuId(null);
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-700 dark:text-slate-200"
                      >
                        <BellOff className="w-3.5 h-3.5" />
                        <span>{conv.isMuted ? 'Unmute alerts' : 'Mute alerts'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdatePrefs(conv.id, { markedUnread: !conv.markedUnread });
                          setOpenMenuId(null);
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-700 dark:text-slate-200"
                      >
                        <span>
                          {conv.markedUnread ? 'Clear unread flag' : 'Mark as unread'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdatePrefs(conv.id, { isArchived: !conv.isArchived });
                          setOpenMenuId(null);
                        }}
                        className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 text-slate-700 dark:text-slate-200"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span>{conv.isArchived ? 'Unarchive chat' : 'Archive chat'}</span>
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
}
