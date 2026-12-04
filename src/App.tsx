import { useCallback, useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  CheckSquare,
  Filter,
  LogOut,
  MessageSquare,
  Moon,
  Shield,
  Sun,
  Users,
} from 'lucide-react';
import type {
  AuthBootstrapStatus,
  ConversationSummary,
  MemberUser,
  MessageItem,
  PresenceStatus,
} from './types/chat';
import { api } from './services/api';
import { sortConversations } from './utils/chatLogic';
import { AuthGate } from './components/AuthGate';
import { Avatar } from './components/Avatar';
import { SidebarPane } from './components/SidebarPane';
import { ChatThreadPane } from './components/ChatThreadPane';
import { InfoDrawer } from './components/InfoDrawer';
import { DirectoryView } from './components/DirectoryView';
import { ActionItemsView } from './components/ActionItemsView';
import { AdminPanel } from './components/AdminPanel';
import { NewChatModal } from './components/NewChatModal';
import {
  FilterWorkspace,
  type ContactDraftSeed,
  type FilterWorkspaceTab,
} from './components/FilterWorkspace';

type WorkspaceTab = 'chats' | 'filters' | 'directory' | 'actions' | 'admin';

export default function App() {
  const [darkMode, setDarkMode] = useState(false);
  const [bootstrap, setBootstrap] = useState<AuthBootstrapStatus | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<MemberUser | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('chats');
  const [filterInitialTab, setFilterInitialTab] =
    useState<FilterWorkspaceTab>('messages');
  const [contactSeed, setContactSeed] = useState<ContactDraftSeed | null>(null);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [members, setMembers] = useState<MemberUser[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [newChatModalOpen, setNewChatModalOpen] = useState(false);

  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);

  const [typingMap, setTypingMap] = useState<Record<string, string[]>>({});
  const [toast, setToast] = useState<string | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);

  const socketRef = useRef<Socket | null>(null);
  const activeConvIdRef = useRef<string | null>(null);
  const currentUserRef = useRef<MemberUser | null>(null);
  const conversationsRef = useRef<ConversationSummary[]>([]);
  const pendingJumpMessageRef = useRef<{ conversationId: string; messageId: string } | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  activeConvIdRef.current = activeConversationId;
  currentUserRef.current = currentUser;
  conversationsRef.current = conversations;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const showToast = useCallback((text: string) => {
    setToast(text);
    window.setTimeout(() => {
      setToast((prev) => (prev === text ? null : prev));
    }, 3500);
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      const status = await api.getBootstrapStatus();
      setBootstrap(status);
    } catch {
      setBootstrap({
        hasClaimedAdmin: true,
        allowedDomain: 'mybazaario.com',
        inviteEnvConfigured: false,
      });
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      loadBootstrap(),
      api.getSession().catch(() => null),
    ]).then(([, session]) => {
      if (!active) return;
      if (session?.authenticated && session.user) {
        setToken(session.token || 'cookie-session');
        setCurrentUser(session.user);
      }
      setCheckingSession(false);
    });
    return () => {
      active = false;
    };
  }, [loadBootstrap]);

  const refreshWorkspace = useCallback(async (authToken: string) => {
    const [convRes, memRes] = await Promise.all([
      api.getConversations(authToken),
      api.getMembers(authToken),
    ]);
    setConversations(convRes.conversations);
    setMembers(memRes.members);
    setActiveConversationId((prev) => {
      if (prev && convRes.conversations.some((c) => c.id === prev)) return prev;
      return convRes.conversations[0]?.id ?? null;
    });
  }, []);

  // Socket.io Real-time lifecycle
  useEffect(() => {
    if (!token || !currentUser || !currentUser.onboardingCompleted) return;

    void refreshWorkspace(token);

    const socket = io({
      auth: token === 'cookie-session' ? {} : { token },
      withCredentials: true,
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
    });

    socket.on('message:created', (incoming: MessageItem) => {
      const activeId = activeConvIdRef.current;
      const me = currentUserRef.current;

      if (incoming.conversationId === activeId) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === incoming.id)) return prev;
          return [...prev, incoming];
        });
        if (me && incoming.senderId !== me.id) {
          void api.markConversationRead(token, incoming.conversationId);
        }
      } else if (me && incoming.senderId !== me.id) {
        const conv = conversationsRef.current.find(
          (c) => c.id === incoming.conversationId,
        );
        if (conv && !conv.isMuted) {
          showToast(
            `${incoming.senderName}: ${incoming.body || 'Sent an attachment'}`,
          );
          if (
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted' &&
            document.hidden
          ) {
            new Notification(`MyBAZAARIO · ${incoming.senderName}`, {
              body: incoming.body || 'Sent an attachment',
            });
          }
        }
      }
    });

    socket.on('message:updated', (updated: MessageItem) => {
      if (updated.conversationId === activeConvIdRef.current) {
        setMessages((prev) =>
          prev.map((m) => (m.id === updated.id ? updated : m)),
        );
      }
    });

    socket.on('message:deleted', (deleted: MessageItem) => {
      if (deleted.conversationId === activeConvIdRef.current) {
        setMessages((prev) =>
          prev.map((m) => (m.id === deleted.id ? deleted : m)),
        );
      }
    });

    socket.on(
      'message:saved',
      (payload: {
        messageId: string;
        saved: boolean;
        tag: string | null;
        note: string | null;
      }) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === payload.messageId
              ? {
                  ...m,
                  isSavedByMe: payload.saved,
                  savedTag: payload.tag,
                  savedNote: payload.note,
                }
              : m,
          ),
        );
      },
    );

    socket.on(
      'message:read',
      (payload: { conversationId: string; userId: string; messageIds: string[] }) => {
        if (payload.conversationId === activeConvIdRef.current) {
          const idSet = new Set(payload.messageIds);
          setMessages((prev) =>
            prev.map((m) =>
              idSet.has(m.id) ? { ...m, readStatus: 'seen', seenByCount: m.seenByCount + 1 } : m,
            ),
          );
        }
      },
    );

    socket.on('conversation:created', (conv: ConversationSummary) => {
      socket.emit('conversation:join', conv.id);
      setConversations((prev) => {
        if (prev.some((c) => c.id === conv.id)) return prev;
        return sortConversations([conv, ...prev]);
      });
    });

    socket.on('conversation:updated', (conv: ConversationSummary) => {
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === conv.id);
        const next = exists
          ? prev.map((c) => (c.id === conv.id ? conv : c))
          : [conv, ...prev];
        return sortConversations(next);
      });
    });

    socket.on('conversation:refresh', () => {
      void api.getConversations(token).then((r) => setConversations(r.conversations));
    });

    socket.on('presence:updated', (updatedMember: MemberUser) => {
      setMembers((prev) =>
        prev.map((m) => (m.id === updatedMember.id ? updatedMember : m)),
      );
      if (currentUserRef.current?.id === updatedMember.id) {
        setCurrentUser(updatedMember);
      }
      setConversations((prev) =>
        prev.map((c) =>
          c.otherMember?.userId === updatedMember.id
            ? {
                ...c,
                otherMember: {
                  ...c.otherMember,
                  presence: updatedMember.presence,
                  customStatus: updatedMember.customStatus,
                },
              }
            : c,
        ),
      );
    });

    socket.on('member:updated', (updatedMember: MemberUser) => {
      setMembers((prev) => {
        const exists = prev.some((m) => m.id === updatedMember.id);
        return exists
          ? prev.map((m) => (m.id === updatedMember.id ? updatedMember : m))
          : [...prev, updatedMember];
      });
    });

    socket.on(
      'typing:update',
      (payload: {
        conversationId: string;
        userId: string;
        userName: string;
        isTyping: boolean;
      }) => {
        if (payload.userId === currentUserRef.current?.id) return;
        const firstName = payload.userName.split(' ')[0];
        setTypingMap((prev) => {
          const currentList = prev[payload.conversationId] ?? [];
          const nextList = payload.isTyping
            ? currentList.includes(firstName)
              ? currentList
              : [...currentList, firstName]
            : currentList.filter((n) => n !== firstName);
          return { ...prev, [payload.conversationId]: nextList };
        });
      },
    );

    socket.on(
      'notification:mention',
      (payload: { senderName: string; preview: string }) => {
        showToast(`@Mention from ${payload.senderName}: ${payload.preview}`);
      },
    );

    return () => {
      socket.disconnect();
      socketRef.current = null;
      setSocketConnected(false);
    };
  }, [token, currentUser?.id, refreshWorkspace, showToast]);

  // Load messages when active conversation changes
  useEffect(() => {
    if (!token || !activeConversationId || !currentUser?.onboardingCompleted) return;
    let active = true;
    setLoadingMessages(true);
    setMessages([]);
    setNextCursor(null);
    setHasMore(false);

    socketRef.current?.emit('conversation:join', activeConversationId);

    const pendingJump =
      pendingJumpMessageRef.current?.conversationId === activeConversationId
        ? pendingJumpMessageRef.current.messageId
        : undefined;
    if (pendingJump) {
      pendingJumpMessageRef.current = null;
    }

    api
      .getMessages(token, activeConversationId, undefined, 35, pendingJump)
      .then((res) => {
        if (!active) return;
        setMessages(res.messages);
        setNextCursor(res.nextCursor);
        setHasMore(res.hasMore);
        if (pendingJump) {
          setHighlightedMessageId(pendingJump);
          if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
          highlightTimerRef.current = window.setTimeout(
            () => setHighlightedMessageId(null),
            3000,
          );
        }
        return api.markConversationRead(token, activeConversationId);
      })
      .then((readRes) => {
        if (!active || !readRes?.conversation) return;
        setConversations((prev) =>
          sortConversations(
            prev.map((c) =>
              c.id === readRes.conversation!.id ? readRes.conversation! : c,
            ),
          ),
        );
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingMessages(false);
      });

    return () => {
      active = false;
    };
  }, [activeConversationId, token]);

  const handleLoadOlder = async () => {
    if (!token || !activeConversationId || !nextCursor || loadingMessages) return;
    setLoadingMessages(true);
    try {
      const res = await api.getMessages(token, activeConversationId, nextCursor);
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const older = res.messages.filter((m) => !existingIds.has(m.id));
        return [...older, ...prev];
      });
      setNextCursor(res.nextCursor);
      setHasMore(res.hasMore);
    } finally {
      setLoadingMessages(false);
    }
  };

  const handleSelectConversation = (conversationId: string, jumpToMsgId?: string) => {
    setActiveTab('chats');
    setMobileShowThread(true);
    if (jumpToMsgId) {
      if (conversationId === activeConversationId && messages.some((m) => m.id === jumpToMsgId)) {
        setHighlightedMessageId(jumpToMsgId);
        if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
        highlightTimerRef.current = window.setTimeout(
          () => setHighlightedMessageId(null),
          3000,
        );
      } else {
        pendingJumpMessageRef.current = { conversationId, messageId: jumpToMsgId };
      }
    }
    setActiveConversationId(conversationId);
  };

  const handleStartDirectChat = async (peerId: string) => {
    if (!token) return;
    try {
      const res = await api.createConversation(token, { type: 'direct', peerId });
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === res.conversation.id);
        return sortConversations(
          exists
            ? prev.map((c) => (c.id === res.conversation.id ? res.conversation : c))
            : [res.conversation, ...prev],
        );
      });
      handleSelectConversation(res.conversation.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not open direct message');
    }
  };

  const handleCreateChannel = async (payload: {
    type: 'group' | 'department';
    name: string;
    description: string;
    department: string;
    memberIds: string[];
  }) => {
    if (!token) return;
    const res = await api.createConversation(token, payload);
    setConversations((prev) => {
      if (prev.some((c) => c.id === res.conversation.id)) return prev;
      return sortConversations([res.conversation, ...prev]);
    });
    handleSelectConversation(res.conversation.id);
  };

  const handleSendMessage = async (payload: {
    body: string;
    replyToId?: string | null;
    attachmentIds?: string[];
    messageType?: 'text' | 'file' | 'image' | 'voice';
    isActionItem?: boolean;
  }) => {
    if (!token || !activeConversationId) return;
    if (
      typeof Notification !== 'undefined' &&
      Notification.permission === 'default'
    ) {
      Notification.requestPermission().catch(() => {});
    }
    const res = await api.sendMessage(token, activeConversationId, payload);
    setMessages((prev) => {
      if (prev.some((m) => m.id === res.message.id)) return prev;
      return [...prev, res.message];
    });
  };

  const handleUpdatePrefs = async (
    conversationId: string,
    prefs: Partial<{
      isPinned: boolean;
      isMuted: boolean;
      isArchived: boolean;
      markedUnread: boolean;
    }>,
  ) => {
    if (!token) return;
    const res = await api.updateConversationPreferences(token, conversationId, prefs);
    setConversations((prev) =>
      sortConversations(
        prev.map((c) => (c.id === conversationId ? res.conversation : c)),
      ),
    );
  };

  const handleUpdateMyStatus = async (payload: {
    presence: PresenceStatus;
    customStatus: string;
  }) => {
    if (!token) return;
    const res = await api.updateMyStatus(token, payload);
    setCurrentUser(res.user);
    setMembers((prev) => prev.map((m) => (m.id === res.user.id ? res.user : m)));
    showToast('Availability status updated.');
  };

  const handleToggleSaveMessage = async (messageId: string) => {
    if (!token) return;
    try {
      const res = await api.saveMessage(token, messageId, { toggle: true });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                isSavedByMe: res.saved,
                savedTag: res.message?.savedTag ?? null,
                savedNote: res.message?.savedNote ?? null,
              }
            : m,
        ),
      );
      showToast(
        res.saved
          ? 'Message bookmarked in Saved Messages.'
          : 'Removed from Saved Messages.',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save message');
    }
  };

  const handleOpenFilterExplorer = (tab: FilterWorkspaceTab = 'messages') => {
    setFilterInitialTab(tab);
    setActiveTab('filters');
  };

  const handleSaveMemberAsContact = (member: {
    id?: string;
    userId?: string;
    name: string;
    email: string;
    role: string;
    department: string;
    phone?: string | null;
  }) => {
    setContactSeed({
      linkedUserId: member.id ?? member.userId ?? null,
      fullName: member.name,
      email: member.email,
      phone: member.phone || '',
      companyOrHub: 'MyBAZAARIO',
      department: member.department,
      designation: member.role,
      category: member.role === 'Admin' ? 'leadership' : 'team',
      visibility: 'team',
    });
    setFilterInitialTab('contacts');
    setActiveTab('filters');
  };

  const handleSignOut = async () => {
    try {
      await api.logout();
    } catch {
      // Ignore network errors on sign out
    }
    socketRef.current?.disconnect();
    setToken(null);
    setCurrentUser(null);
    setConversations([]);
    setMessages([]);
    setActiveConversationId(null);
    void loadBootstrap();
  };

  if (!bootstrap || checkingSession) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-[#0B1215] flex items-center justify-center text-sm text-slate-500">
        Connecting to MyBAZAARIO Connect...
      </div>
    );
  }

  if (!token || !currentUser || !currentUser.onboardingCompleted) {
    return (
      <AuthGate
        bootstrap={bootstrap}
        darkMode={darkMode}
        onToggleDark={() => setDarkMode((d) => !d)}
        pendingOnboarding={
          token && currentUser && !currentUser.onboardingCompleted
            ? { token, user: currentUser }
            : null
        }
        onCancelOnboarding={() => {
          void handleSignOut();
        }}
        onAuthenticated={(newToken, user) => {
          setToken(newToken);
          setCurrentUser(user);
        }}
      />
    );
  }

  const activeConversation =
    conversations.find((c) => c.id === activeConversationId) ?? null;

  const totalUnreadChats = conversations.filter(
    (c) => !c.isArchived && (c.unreadCount > 0 || c.markedUnread),
  ).length;
  const pendingApprovalCount = members.filter(
    (m) => m.accountStatus === 'pending',
  ).length;

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col md:flex-row bg-slate-50 dark:bg-[#0B1215] text-slate-900 dark:text-slate-100">
      {/* Desktop Left Workspace Rail */}
      <nav
        aria-label="Workspace navigation"
        className="hidden md:flex w-16 shrink-0 flex-col items-center justify-between py-4 bg-slate-100 dark:bg-[#0E171C] border-r border-slate-200 dark:border-slate-800"
      >
        <div className="flex flex-col items-center gap-3">
          <div
            title={`MyBAZAARIO Connect (${socketConnected ? 'Real-time connected' : 'Reconnecting'})`}
            className="h-10 w-10 rounded-xl bg-emerald-700 text-white font-bold text-sm flex items-center justify-center tracking-tight"
          >
            MB
          </div>

          <button
            type="button"
            onClick={() => setActiveTab('chats')}
            aria-label="Chats and Channels"
            title="Chats & Channels"
            className={`relative min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors ${
              activeTab === 'chats'
                ? 'bg-emerald-700 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <MessageSquare className="w-5 h-5" />
            {totalUnreadChats > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold flex items-center justify-center">
                {totalUnreadChats}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('filters')}
            aria-label="Filter Explorer and Saved Contacts"
            title="Filter Messages, Saved Contacts & Bookmarks"
            className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors ${
              activeTab === 'filters'
                ? 'bg-emerald-700 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Filter className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('directory')}
            aria-label="Team Directory"
            title="Team Directory & Status"
            className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors ${
              activeTab === 'directory'
                ? 'bg-emerald-700 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Users className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('actions')}
            aria-label="Action Items and Pinned Decisions"
            title="Action Items & Pinned Decisions"
            className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors ${
              activeTab === 'actions'
                ? 'bg-emerald-700 text-white'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <CheckSquare className="w-5 h-5" />
          </button>

          {currentUser.role === 'Admin' && (
            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              aria-label="Admin Access Control"
              title="Admin Access Control"
              className={`relative min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors ${
                activeTab === 'admin'
                  ? 'bg-emerald-700 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <Shield className="w-5 h-5" />
              {pendingApprovalCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-600 text-white text-[10px] font-mono font-bold flex items-center justify-center">
                  {pendingApprovalCount}
                </span>
              )}
            </button>
          )}
        </div>

        <div className="flex flex-col items-center gap-2.5">
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
            title={darkMode ? 'Light mode' : 'Dark mode'}
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800"
          >
            {darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('directory')}
            aria-label="Your profile and status"
            title={`${currentUser.name} (${currentUser.presence})`}
            className="rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
          >
            <Avatar
              name={currentUser.name}
              avatarUrl={currentUser.avatarUrl}
              presence={currentUser.presence}
              size="sm"
            />
          </button>

          <button
            type="button"
            onClick={handleSignOut}
            aria-label="Sign out"
            title="Sign out"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </nav>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
        {activeTab === 'chats' && (
          <>
            <div
              className={`${
                mobileShowThread ? 'hidden md:flex' : 'flex w-full md:w-auto'
              } h-full min-h-0`}
            >
              <SidebarPane
                token={token}
                currentUser={currentUser}
                conversations={conversations}
                activeConversationId={activeConversationId}
                typingMap={typingMap}
                onSelectConversation={handleSelectConversation}
                onStartDirectChat={handleStartDirectChat}
                onOpenNewChatModal={() => setNewChatModalOpen(true)}
                onOpenFilterExplorer={handleOpenFilterExplorer}
                onUpdatePrefs={handleUpdatePrefs}
              />
            </div>

            <div
              className={`${
                mobileShowThread ? 'flex w-full' : 'hidden md:flex'
              } flex-1 min-w-0 h-full min-h-0`}
            >
              {activeConversation ? (
                <>
                  <ChatThreadPane
                    token={token}
                    currentUser={currentUser}
                    conversation={activeConversation}
                    members={members}
                    messages={messages}
                    hasMore={hasMore}
                    loadingMessages={loadingMessages}
                    typingUsers={typingMap[activeConversation.id] ?? []}
                    highlightedMessageId={highlightedMessageId}
                    infoOpen={infoOpen}
                    onBackMobile={() => setMobileShowThread(false)}
                    onToggleInfo={() => setInfoOpen((v) => !v)}
                    onLoadOlder={handleLoadOlder}
                    onSendMessage={handleSendMessage}
                    onTypingChange={(isTyping) => {
                      socketRef.current?.emit(
                        isTyping ? 'typing:start' : 'typing:stop',
                        { conversationId: activeConversation.id },
                      );
                    }}
                    onEditMessage={async (messageId, newBody) => {
                      await api.editMessage(token, messageId, newBody);
                    }}
                    onDeleteMessage={(messageId) => {
                      void api.deleteMessage(token, messageId);
                    }}
                    onPinMessage={(messageId) => {
                      void api.togglePinMessage(token, messageId);
                    }}
                    onToggleActionItem={(messageId, toggleComplete) => {
                      void api.toggleActionItem(token, messageId, toggleComplete);
                    }}
                    onToggleSaveMessage={(messageId) => {
                      void handleToggleSaveMessage(messageId);
                    }}
                    onReaction={(messageId, emoji) => {
                      void api.toggleReaction(token, messageId, emoji);
                    }}
                    onJumpToMessage={(messageId) => {
                      setHighlightedMessageId(messageId);
                      window.setTimeout(() => setHighlightedMessageId(null), 2400);
                    }}
                    onToast={showToast}
                  />

                  {infoOpen && (
                    <InfoDrawer
                      token={token}
                      conversation={activeConversation}
                      allMembers={members}
                      refreshSignal={
                        messages.length +
                        messages.filter((m) => m.isPinned || m.isActionItem).length
                      }
                      onClose={() => setInfoOpen(false)}
                      onUpdatePrefs={handleUpdatePrefs}
                      onJumpToMessage={(messageId) => {
                        setHighlightedMessageId(messageId);
                        if (window.innerWidth < 1024) setInfoOpen(false);
                        window.setTimeout(() => setHighlightedMessageId(null), 2400);
                      }}
                      onToggleActionItem={(messageId, toggleComplete) => {
                        void api.toggleActionItem(token, messageId, toggleComplete);
                      }}
                      onStartDirectChat={handleStartDirectChat}
                      onSaveAsContact={(m) => handleSaveMemberAsContact(m)}
                      onToast={showToast}
                    />
                  )}
                </>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2 bg-slate-50 dark:bg-[#0B1215]">
                  <p className="text-base font-bold text-slate-900 dark:text-white">
                    Select a channel or teammate
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm">
                    Pick a department channel or direct message on the left to view real-time
                    updates and shared files.
                  </p>
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'filters' && (
          <FilterWorkspace
            token={token}
            currentUser={currentUser}
            conversations={conversations}
            members={members}
            initialTab={filterInitialTab}
            contactSeed={contactSeed}
            onClearContactSeed={() => setContactSeed(null)}
            onJumpToMessage={handleSelectConversation}
            onStartDirectChat={handleStartDirectChat}
            onMessageSavedUpdated={(messageId, isSaved, tag, note) => {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === messageId
                    ? {
                        ...m,
                        isSavedByMe: isSaved,
                        savedTag: tag,
                        savedNote: note,
                      }
                    : m,
                ),
              );
            }}
            onToast={showToast}
          />
        )}

        {activeTab === 'directory' && (
          <DirectoryView
            currentUser={currentUser}
            members={members}
            onStartDirectChat={handleStartDirectChat}
            onSaveAsContact={(m) => handleSaveMemberAsContact(m)}
            onUpdateMyStatus={handleUpdateMyStatus}
            onSignOut={handleSignOut}
          />
        )}

        {activeTab === 'actions' && (
          <ActionItemsView
            token={token}
            onJumpToMessage={handleSelectConversation}
            onToggleComplete={async (messageId) => {
              await api.toggleActionItem(token, messageId, true);
            }}
          />
        )}

        {activeTab === 'admin' && currentUser.role === 'Admin' && (
          <AdminPanel
            token={token}
            currentUser={currentUser}
            members={members}
            onRefreshMembers={async () => {
              const res = await api.getMembers(token);
              setMembers(res.members);
            }}
            onToast={showToast}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar (hidden when inside an active thread) */}
      {!(activeTab === 'chats' && mobileShowThread) && (
        <nav
          aria-label="Mobile workspace tabs"
          className="md:hidden h-14 shrink-0 bg-white dark:bg-[#111B21] border-t border-slate-200 dark:border-slate-800 flex items-center justify-around px-2"
        >
          <button
            type="button"
            onClick={() => setActiveTab('chats')}
            className={`flex flex-col items-center justify-center min-w-[52px] min-h-[44px] text-[10px] font-semibold ${
              activeTab === 'chats'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <MessageSquare className="w-5 h-5 mb-0.5" />
            <span>Chats</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('filters')}
            className={`flex flex-col items-center justify-center min-w-[52px] min-h-[44px] text-[10px] font-semibold ${
              activeTab === 'filters'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Filter className="w-5 h-5 mb-0.5" />
            <span>Filters</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('directory')}
            className={`flex flex-col items-center justify-center min-w-[52px] min-h-[44px] text-[10px] font-semibold ${
              activeTab === 'directory'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <Users className="w-5 h-5 mb-0.5" />
            <span>Team</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('actions')}
            className={`flex flex-col items-center justify-center min-w-[56px] min-h-[44px] text-[10px] font-semibold ${
              activeTab === 'actions'
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <CheckSquare className="w-5 h-5 mb-0.5" />
            <span>Actions</span>
          </button>
          {currentUser.role === 'Admin' && (
            <button
              type="button"
              onClick={() => setActiveTab('admin')}
              className={`flex flex-col items-center justify-center min-w-[56px] min-h-[44px] text-[10px] font-semibold ${
                activeTab === 'admin'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Shield className="w-5 h-5 mb-0.5" />
              <span>Admin</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setDarkMode((d) => !d)}
            aria-label="Toggle theme"
            className="flex flex-col items-center justify-center min-w-[48px] min-h-[44px] text-[10px] font-semibold text-slate-500 dark:text-slate-400"
          >
            {darkMode ? (
              <Sun className="w-5 h-5 mb-0.5" />
            ) : (
              <Moon className="w-5 h-5 mb-0.5" />
            )}
            <span>Theme</span>
          </button>
        </nav>
      )}

      {newChatModalOpen && (
        <NewChatModal
          currentUser={currentUser}
          members={members}
          onClose={() => setNewChatModalOpen(false)}
          onStartDirectChat={handleStartDirectChat}
          onCreateChannel={handleCreateChannel}
        />
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-16 md:bottom-5 right-5 z-50 max-w-sm px-4 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
