import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowLeft,
  CheckSquare,
  Info,
  Mic,
  Paperclip,
  Pause,
  Pin,
  Play,
  Search,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AttachmentItem,
  ConversationSummary,
  MemberUser,
  MessageItem,
} from '../types/chat';
import { uploadAttachmentWithProgress } from '../services/api';
import {
  formatDateSeparator,
  formatDuration,
  formatFileSize,
  getAudioExtensionForMime,
  getMicrophoneErrorMessage,
  pickSupportedAudioMimeType,
} from '../utils/chatLogic';
import { Avatar } from './Avatar';
import { MessageBubble } from './MessageBubble';

type VoiceRecordState = 'idle' | 'recording' | 'paused';

interface RecordedVoiceClip {
  blob: Blob;
  url: string;
  mimeType: string;
  filename: string;
  durationSec: number;
}

interface ChatThreadPaneProps {
  token: string;
  currentUser: MemberUser;
  conversation: ConversationSummary;
  members: MemberUser[];
  messages: MessageItem[];
  hasMore: boolean;
  loadingMessages: boolean;
  typingUsers: string[];
  highlightedMessageId: string | null;
  infoOpen: boolean;
  onBackMobile: () => void;
  onToggleInfo: () => void;
  onLoadOlder: () => void;
  onSendMessage: (payload: {
    body: string;
    replyToId?: string | null;
    attachmentIds?: string[];
    messageType?: 'text' | 'file' | 'image' | 'voice';
    isActionItem?: boolean;
  }) => Promise<void>;
  onTypingChange: (isTyping: boolean) => void;
  onEditMessage: (messageId: string, newBody: string) => Promise<void>;
  onDeleteMessage: (messageId: string) => void;
  onPinMessage: (messageId: string) => void;
  onToggleActionItem: (messageId: string, toggleComplete?: boolean) => void;
  onToggleSaveMessage?: (messageId: string) => void;
  onReaction: (messageId: string, emoji: string) => void;
  onJumpToMessage: (messageId: string) => void;
  onToast: (text: string) => void;
}

export function ChatThreadPane({
  token,
  currentUser,
  conversation,
  members,
  messages,
  hasMore,
  loadingMessages,
  typingUsers,
  highlightedMessageId,
  infoOpen,
  onBackMobile,
  onToggleInfo,
  onLoadOlder,
  onSendMessage,
  onTypingChange,
  onEditMessage,
  onDeleteMessage,
  onPinMessage,
  onToggleActionItem,
  onToggleSaveMessage,
  onReaction,
  onJumpToMessage,
  onToast,
}: ChatThreadPaneProps) {
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<MessageItem | null>(null);
  const [markAsAction, setMarkAsAction] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<AttachmentItem[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [threadSearchOpen, setThreadSearchOpen] = useState(false);
  const [threadSearch, setThreadSearch] = useState('');
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);

  // Voice recording & staged voice clip state
  const [voiceState, setVoiceState] = useState<VoiceRecordState>('idle');
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [audioLevels, setAudioLevels] = useState<number[]>([22, 34, 28, 42, 30, 24]);
  const [recordedVoice, setRecordedVoice] = useState<RecordedVoiceClip | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const accumulatedMsRef = useRef<number>(0);
  const segmentStartMsRef = useRef<number | null>(null);
  const discardOnStopRef = useRef<boolean>(false);
  const autoSendOnStopRef = useRef<boolean>(false);
  const recordedVoiceUrlRef = useRef<string | null>(null);
  const conversationIdRef = useRef<string>(conversation.id);
  conversationIdRef.current = conversation.id;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const typingTimeoutRef = useRef<number | null>(null);

  const pinnedMessages = messages.filter((m) => m.isPinned && !m.deletedAt);
  const latestPinned = pinnedMessages[pinnedMessages.length - 1] ?? null;

  const cleanupAudioCapture = () => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (meterRafRef.current) {
      window.cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    if (audioContextRef.current) {
      if (audioContextRef.current.state !== 'closed') {
        void audioContextRef.current.close().catch(() => {});
      }
      audioContextRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
    segmentStartMsRef.current = null;
    setAudioLevels([22, 34, 28, 42, 30, 24]);
  };

  const clearRecordedVoice = () => {
    if (recordedVoiceUrlRef.current) {
      URL.revokeObjectURL(recordedVoiceUrlRef.current);
      recordedVoiceUrlRef.current = null;
    }
    setRecordedVoice(null);
  };

  useEffect(() => {
    if (!highlightedMessageId) {
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [conversation.id, messages.length, highlightedMessageId]);

  useEffect(() => {
    if (!highlightedMessageId) return;
    const el = document.getElementById(`msg-${highlightedMessageId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightedMessageId, messages.length]);

  useEffect(() => {
    return () => {
      discardOnStopRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore cleanup stop errors
        }
      }
      cleanupAudioCapture();
      clearRecordedVoice();
      setVoiceState('idle');
      setRecordSeconds(0);
    };
  }, [conversation.id]);

  useEffect(() => {
    return () => {
      if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
      discardOnStopRef.current = true;
      cleanupAudioCapture();
      if (recordedVoiceUrlRef.current) {
        URL.revokeObjectURL(recordedVoiceUrlRef.current);
        recordedVoiceUrlRef.current = null;
      }
    };
  }, []);

  const handleDraftChange = (val: string) => {
    setDraft(val);
    const match = /(?:^|\s)@([a-zA-Z0-9._-]{0,20})$/.exec(val);
    setMentionQuery(match ? match[1].toLowerCase() : null);

    onTypingChange(true);
    if (typingTimeoutRef.current) window.clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = window.setTimeout(() => {
      onTypingChange(false);
    }, 1800);
  };

  const insertMention = (member: MemberUser) => {
    const handle = member.email.split('@')[0];
    const next = draft.replace(/@([a-zA-Z0-9._-]{0,20})$/, `@${handle} `);
    setDraft(next);
    setMentionQuery(null);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    setUploadProgress(0);
    try {
      const attachment = await uploadAttachmentWithProgress(
        token,
        conversation.id,
        file,
        file.name,
        (pct) => setUploadProgress(pct),
      );
      setPendingAttachments((prev) => [...prev, attachment]);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'File upload failed');
    } finally {
      setUploadProgress(null);
    }
  };

  const sendVoiceBlob = async (
    blob: Blob,
    filename: string,
    durationSec: number,
    captionText: string,
    targetConversationId: string,
  ) => {
    setSending(true);
    setUploadProgress(0);
    try {
      const att = await uploadAttachmentWithProgress(
        token,
        targetConversationId,
        blob,
        filename,
        (pct) => setUploadProgress(pct),
        durationSec,
      );
      await onSendMessage({
        body: captionText,
        replyToId: replyTo?.id ?? null,
        attachmentIds: [att.id, ...pendingAttachments.map((a) => a.id)],
        messageType: 'voice',
        isActionItem: markAsAction,
      });
      setDraft('');
      setReplyTo(null);
      setPendingAttachments([]);
      setMarkAsAction(false);
      setMentionQuery(null);
      onTypingChange(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Voice note upload failed');
    } finally {
      setUploadProgress(null);
      setSending(false);
    }
  };

  const startVoiceNote = async () => {
    if (voiceState !== 'idle' || uploadProgress !== null) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onToast('Voice recording is not supported in this browser.');
      return;
    }

    clearRecordedVoice();
    const targetConvId = conversation.id;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const preferredMime = pickSupportedAudioMimeType((mime) =>
        typeof MediaRecorder.isTypeSupported === 'function'
          ? MediaRecorder.isTypeSupported(mime)
          : false,
      );

      let recorder: MediaRecorder;
      try {
        recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);
      } catch {
        recorder = new MediaRecorder(stream);
      }

      audioChunksRef.current = [];
      discardOnStopRef.current = false;
      autoSendOnStopRef.current = false;
      accumulatedMsRef.current = 0;
      segmentStartMsRef.current = Date.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const finalMs =
          accumulatedMsRef.current +
          (segmentStartMsRef.current ? Date.now() - segmentStartMsRef.current : 0);
        const shouldDiscard = discardOnStopRef.current;
        const shouldAutoSend = autoSendOnStopRef.current;
        const resolvedMime =
          (recorder.mimeType || preferredMime || 'audio/webm').split(';')[0].trim() ||
          'audio/webm';
        const chunks = [...audioChunksRef.current];
        audioChunksRef.current = [];

        cleanupAudioCapture();
        setVoiceState('idle');

        if (shouldDiscard || conversationIdRef.current !== targetConvId) {
          setRecordSeconds(0);
          return;
        }

        const blob = new Blob(chunks, { type: resolvedMime });
        if (blob.size <= 0) {
          setRecordSeconds(0);
          onToast('No audio captured. Hold or speak slightly longer before stopping.');
          return;
        }

        const durationSec = Math.max(1, Math.round(finalMs / 1000));
        const ext = getAudioExtensionForMime(resolvedMime);
        const filename = `voice-note-${Date.now()}.${ext}`;
        setRecordSeconds(0);

        if (shouldAutoSend) {
          await sendVoiceBlob(blob, filename, durationSec, draft.trim(), targetConvId);
        } else {
          const objectUrl = URL.createObjectURL(blob);
          recordedVoiceUrlRef.current = objectUrl;
          setRecordedVoice({
            blob,
            url: objectUrl,
            mimeType: resolvedMime,
            filename,
            durationSec,
          });
        }
      };

      // Live audio waveform visualization via Web Audio AnalyserNode (best-effort)
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          audioContextRef.current = ctx;
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 32;
          source.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);

          let lastPaint = 0;
          const tickMeter = (ts: number) => {
            if (!mediaStreamRef.current) return;
            if (ts - lastPaint >= 90) {
              lastPaint = ts;
              analyser.getByteFrequencyData(data);
              const bars: number[] = [];
              for (let i = 0; i < 6; i++) {
                const raw = data[i % data.length] ?? 0;
                bars.push(Math.max(18, Math.min(100, Math.round((raw / 255) * 100))));
              }
              setAudioLevels(bars);
            }
            meterRafRef.current = window.requestAnimationFrame(tickMeter);
          };
          meterRafRef.current = window.requestAnimationFrame(tickMeter);
        }
      } catch {
        // Fallback to static bars if Web Audio API is unavailable
      }

      mediaRecorderRef.current = recorder;
      setRecordSeconds(0);
      setVoiceState('recording');
      recorder.start(250);

      recordTimerRef.current = window.setInterval(() => {
        const elapsed =
          accumulatedMsRef.current +
          (segmentStartMsRef.current ? Date.now() - segmentStartMsRef.current : 0);
        setRecordSeconds(Math.floor(elapsed / 1000));
      }, 250);
    } catch (err) {
      cleanupAudioCapture();
      setVoiceState('idle');
      const errName = err instanceof DOMException ? err.name : undefined;
      onToast(getMicrophoneErrorMessage(errName));
    }
  };

  const pauseOrResumeVoiceNote = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder) return;
    if (voiceState === 'recording' && typeof recorder.pause === 'function') {
      if (segmentStartMsRef.current) {
        accumulatedMsRef.current += Date.now() - segmentStartMsRef.current;
        segmentStartMsRef.current = null;
      }
      recorder.pause();
      setVoiceState('paused');
    } else if (voiceState === 'paused' && typeof recorder.resume === 'function') {
      segmentStartMsRef.current = Date.now();
      recorder.resume();
      setVoiceState('recording');
    }
  };

  const discardVoiceNote = () => {
    discardOnStopRef.current = true;
    autoSendOnStopRef.current = false;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
        return;
      } catch {
        // Fall through to manual cleanup
      }
    }
    cleanupAudioCapture();
    setVoiceState('idle');
    setRecordSeconds(0);
  };

  const stopAndPreviewVoiceNote = () => {
    discardOnStopRef.current = false;
    autoSendOnStopRef.current = false;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
  };

  const stopAndSendVoiceNote = () => {
    discardOnStopRef.current = false;
    autoSendOnStopRef.current = true;
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    }
  };

  const submitMessage = async (e?: FormEvent) => {
    e?.preventDefault();
    if (sending || uploadProgress !== null) return;
    if (!draft.trim() && pendingAttachments.length === 0 && !recordedVoice) return;

    setSending(true);
    try {
      if (recordedVoice) {
        const clip = recordedVoice;
        clearRecordedVoice();
        await sendVoiceBlob(
          clip.blob,
          clip.filename,
          clip.durationSec,
          draft.trim(),
          conversation.id,
        );
        return;
      }

      const firstAtt = pendingAttachments[0];
      const msgType = firstAtt
        ? firstAtt.mimeType.startsWith('image/')
          ? 'image'
          : firstAtt.mimeType.startsWith('audio/')
            ? 'voice'
            : 'file'
        : 'text';

      await onSendMessage({
        body: draft.trim(),
        replyToId: replyTo?.id ?? null,
        attachmentIds: pendingAttachments.map((a) => a.id),
        messageType: msgType,
        isActionItem: markAsAction,
      });
      setDraft('');
      setReplyTo(null);
      setPendingAttachments([]);
      setMarkAsAction(false);
      setMentionQuery(null);
      onTypingChange(false);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to send message');
    } finally {
      setSending(false);
    }
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void submitMessage();
    }
  };

  const visibleMessages = threadSearch.trim()
    ? messages.filter((m) =>
        m.body.toLowerCase().includes(threadSearch.trim().toLowerCase()),
      )
    : messages;

  const mentionCandidates =
    mentionQuery !== null
      ? members
          .filter(
            (m) =>
              m.accountStatus === 'active' &&
              (m.name.toLowerCase().includes(mentionQuery) ||
                m.email.toLowerCase().includes(mentionQuery)),
          )
          .slice(0, 5)
      : [];

  return (
    <section className="flex-1 min-w-0 h-full flex flex-col bg-[#F4F6F8] dark:bg-[#0B1215]">
      {/* Thread Header */}
      <header className="px-4 py-3 bg-white dark:bg-[#111B21] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            aria-label="Back to chat list"
            className="md:hidden min-h-[44px] min-w-[44px] -ml-2 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          <Avatar
            name={conversation.name}
            avatarUrl={conversation.otherMember?.avatarUrl}
            presence={conversation.otherMember?.presence}
            isChannel={conversation.type !== 'direct'}
            isDepartment={conversation.type === 'department'}
            size="md"
          />

          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
              {conversation.type === 'direct'
                ? conversation.name
                : `#${conversation.name}`}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {typingUsers.length > 0 ? (
                <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                  {typingUsers.join(', ')} is typing...
                </span>
              ) : conversation.type === 'direct' && conversation.otherMember ? (
                <>
                  {conversation.otherMember.role} · {conversation.otherMember.presence}
                  {conversation.otherMember.customStatus
                    ? ` · ${conversation.otherMember.customStatus}`
                    : ''}
                </>
              ) : (
                <>
                  {conversation.memberCount} members
                  {conversation.department ? ` · ${conversation.department}` : ''}
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setThreadSearchOpen((v) => !v);
              setThreadSearch('');
            }}
            aria-label="Search in conversation"
            className={`min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center transition-colors ${
              threadSearchOpen
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onToggleInfo}
            aria-label={infoOpen ? 'Close channel info' : 'Open channel info'}
            className={`min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center transition-colors ${
              infoOpen
                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Info className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* In-Thread Search Bar */}
      {threadSearchOpen && (
        <div className="px-4 py-2 bg-white dark:bg-[#111B21] border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <Search className="w-4 h-4 text-slate-400" />
          <input
            type="search"
            value={threadSearch}
            onChange={(e) => setThreadSearch(e.target.value)}
            placeholder="Filter messages in this thread..."
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white focus:outline-none"
          />
          <button
            type="button"
            onClick={() => {
              setThreadSearchOpen(false);
              setThreadSearch('');
            }}
            aria-label="Close thread search"
            className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Pinned Announcement Banner */}
      {latestPinned && (
        <button
          type="button"
          onClick={() => onJumpToMessage(latestPinned.id)}
          className="w-full px-4 py-2 bg-amber-50/90 dark:bg-amber-950/30 border-b border-amber-200/80 dark:border-amber-800/50 flex items-center justify-between gap-3 text-left hover:bg-amber-100/70 dark:hover:bg-amber-950/50 transition-colors"
        >
          <div className="flex items-center gap-2 min-w-0">
            <Pin className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
            <span className="text-xs font-semibold text-amber-900 dark:text-amber-200 shrink-0">
              Pinned ({pinnedMessages.length}):
            </span>
            <span className="text-xs text-amber-800 dark:text-amber-300 truncate">
              {latestPinned.body || 'Pinned attachment'}
            </span>
          </div>
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400 shrink-0">
            Jump
          </span>
        </button>
      )}

      {/* Message Timeline */}
      <div className="flex-1 overflow-y-auto chat-scroll px-4 sm:px-6 py-4 space-y-3">
        {hasMore && (
          <div className="flex justify-center pb-2">
            <button
              type="button"
              onClick={onLoadOlder}
              disabled={loadingMessages}
              className="px-3.5 py-1.5 rounded-xl bg-white dark:bg-[#18242B] border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
            >
              {loadingMessages ? 'Loading older...' : 'Load older messages'}
            </button>
          </div>
        )}

        {loadingMessages && messages.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500 dark:text-slate-400">
            Loading conversation history...
          </div>
        ) : visibleMessages.length === 0 ? (
          <div className="py-16 text-center space-y-1">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No messages here yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Send the first update to start collaborating with the team.
            </p>
          </div>
        ) : (
          visibleMessages.map((msg, idx) => {
            const prev = idx > 0 ? visibleMessages[idx - 1] : null;
            const label = formatDateSeparator(msg.createdAt);
            const prevLabel = prev ? formatDateSeparator(prev.createdAt) : '';
            const showDateSeparator = label !== prevLabel;

            return (
              <div key={msg.id} className="space-y-3">
                {showDateSeparator && (
                  <div className="flex justify-center my-2">
                    <span className="px-3 py-1 rounded-lg bg-white/90 dark:bg-[#18242B] border border-slate-200/80 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {label}
                    </span>
                  </div>
                )}

                <MessageBubble
                  token={token}
                  message={msg}
                  currentUser={currentUser}
                  isGroup={conversation.type !== 'direct'}
                  isHighlighted={highlightedMessageId === msg.id}
                  onReply={(m) => setReplyTo(m)}
                  onJumpToMessage={onJumpToMessage}
                  onEdit={onEditMessage}
                  onDelete={onDeleteMessage}
                  onPin={onPinMessage}
                  onToggleActionItem={onToggleActionItem}
                  onToggleSave={onToggleSaveMessage}
                  onReaction={onReaction}
                  onCopyReference={(link) => {
                    const full = `${window.location.origin}${link}`;
                    navigator.clipboard?.writeText(full).catch(() => {});
                    onToast('Message reference link copied.');
                  }}
                />
              </div>
            );
          })
        )}
        <div ref={endRef} />
      </div>

      {/* Composer Bar */}
      <div className="relative bg-white dark:bg-[#111B21] border-t border-slate-200 dark:border-slate-800 px-4 py-3 shrink-0 space-y-2">
        {/* @Mention Autocomplete */}
        {mentionCandidates.length > 0 && (
          <div className="absolute bottom-full left-4 mb-2 w-72 rounded-xl bg-white dark:bg-[#18242B] border border-slate-200 dark:border-slate-700 shadow-lg py-1 z-30">
            {mentionCandidates.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => insertMention(m)}
                className="w-full px-3 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 text-xs"
              >
                <Avatar name={m.name} avatarUrl={m.avatarUrl} size="xs" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-slate-900 dark:text-white truncate">
                    {m.name}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    @{m.email.split('@')[0]} · {m.department}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}

        {replyTo && (
          <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#18242B] border border-slate-200 dark:border-slate-700 text-xs">
            <div className="min-w-0">
              <p className="font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                Replying to {replyTo.senderName}
              </p>
              <p className="text-slate-600 dark:text-slate-300 truncate">
                {replyTo.body || 'Attachment'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setReplyTo(null)}
              aria-label="Cancel reply"
              className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {pendingAttachments.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {pendingAttachments.map((att) => (
              <div
                key={att.id}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200"
              >
                <span className="truncate max-w-[180px]">{att.originalName}</span>
                <span className="font-mono text-[11px] opacity-75">
                  {formatFileSize(att.sizeBytes)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setPendingAttachments((prev) => prev.filter((a) => a.id !== att.id))
                  }
                  aria-label={`Remove ${att.originalName}`}
                  className="hover:text-rose-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        {recordedVoice && voiceState === 'idle' && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-xl bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800">
            <div className="flex items-center gap-2.5 flex-1 min-w-[220px]">
              <div className="h-8 w-8 rounded-full bg-emerald-700 text-white flex items-center justify-center shrink-0">
                <Mic className="w-4 h-4" />
              </div>
              <audio
                controls
                src={recordedVoice.url}
                aria-label="Voice note preview"
                className="h-8 flex-1 min-w-[160px]"
              />
              <span className="text-[11px] font-mono tabular-nums text-emerald-900 dark:text-emerald-200 shrink-0">
                {formatDuration(recordedVoice.durationSec)} ·{' '}
                {formatFileSize(recordedVoice.blob.size)}
              </span>
            </div>
            <button
              type="button"
              onClick={clearRecordedVoice}
              aria-label="Remove voice note"
              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-white/70 dark:hover:bg-slate-800 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        )}

        {uploadProgress !== null && (
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              <span>Uploading attachment...</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-600 transition-all"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        <form onSubmit={submitMessage} className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            className="hidden"
            onChange={handleFileChange}
            accept="image/*,.pdf,.csv,.xls,.xlsx,.doc,.docx,.txt,.md,.json,audio/*"
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={voiceState !== 'idle'}
            aria-label="Attach file or image"
            title="Attach file, spreadsheet, PDF, or image"
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 transition-colors shrink-0"
          >
            <Paperclip className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => setMarkAsAction((v) => !v)}
            aria-label="Toggle action item flag"
            aria-pressed={markAsAction}
            title="Mark message as Action Item"
            className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center transition-colors shrink-0 ${
              markAsAction
                ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <CheckSquare className="w-5 h-5" />
          </button>

          {voiceState !== 'idle' ? (
            <div
              data-testid="voice-recorder-bar"
              className="flex-1 min-h-[44px] px-3 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 flex items-center justify-between gap-2 flex-wrap sm:flex-nowrap"
            >
              <div className="flex items-center gap-2.5 text-xs font-medium text-rose-700 dark:text-rose-300 min-w-0">
                <span
                  className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                    voiceState === 'recording' ? 'bg-rose-600 animate-pulse' : 'bg-amber-500'
                  }`}
                />
                <span className="truncate">
                  {voiceState === 'paused' ? 'Paused' : 'Recording'}
                </span>
                <span className="font-mono tabular-nums font-semibold">
                  {formatDuration(recordSeconds)}
                </span>
                <div
                  className="hidden sm:flex items-center gap-0.5 h-5"
                  aria-hidden="true"
                >
                  {audioLevels.map((lvl, idx) => (
                    <span
                      key={idx}
                      className="w-1 rounded-full bg-rose-500/80 dark:bg-rose-400/80 transition-all duration-100"
                      style={{
                        height: `${voiceState === 'paused' ? 20 : lvl}%`,
                      }}
                    />
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={discardVoiceNote}
                  aria-label="Discard voice note"
                  title="Discard recording"
                  className="min-h-[34px] min-w-[34px] px-2 rounded-lg text-slate-600 dark:text-slate-300 hover:text-rose-700 hover:bg-rose-100/80 dark:hover:bg-rose-900/40 flex items-center justify-center transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={pauseOrResumeVoiceNote}
                  aria-label={
                    voiceState === 'paused'
                      ? 'Resume voice recording'
                      : 'Pause voice recording'
                  }
                  title={voiceState === 'paused' ? 'Resume' : 'Pause'}
                  className="min-h-[34px] min-w-[34px] px-2 rounded-lg bg-white/80 dark:bg-[#111B21] border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 hover:bg-white flex items-center justify-center transition-colors"
                >
                  {voiceState === 'paused' ? (
                    <Play className="w-3.5 h-3.5" />
                  ) : (
                    <Pause className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={stopAndPreviewVoiceNote}
                  aria-label="Stop and preview voice note"
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white dark:bg-[#111B21] border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold flex items-center gap-1.5 hover:bg-rose-100/50 transition-colors"
                >
                  <Square className="w-3 h-3" />
                  <span>Preview</span>
                </button>
                <button
                  type="button"
                  onClick={stopAndSendVoiceNote}
                  aria-label="Stop and send voice note"
                  className="min-h-[34px] px-3 py-1 rounded-lg bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-emerald-800 transition-colors"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              </div>
            </div>
          ) : (
            <textarea
              rows={1}
              value={draft}
              onChange={(e) => handleDraftChange(e.target.value)}
              onKeyDown={handleComposerKeyDown}
              aria-label={`Message ${conversation.name}`}
              placeholder={
                recordedVoice
                  ? 'Add an optional caption for this voice note...'
                  : `Message ${
                      conversation.type === 'direct'
                        ? conversation.name
                        : `#${conversation.name}`
                    } (use @ to mention)`
              }
              className="flex-1 min-h-[44px] max-h-32 px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600 resize-none"
            />
          )}

          {!draft.trim() &&
          pendingAttachments.length === 0 &&
          !recordedVoice &&
          voiceState === 'idle' ? (
            <button
              type="button"
              onClick={startVoiceNote}
              disabled={sending || uploadProgress !== null}
              aria-label="Record voice note"
              title="Record voice note"
              className="min-h-[44px] min-w-[44px] rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 flex items-center justify-center transition-colors shrink-0"
            >
              <Mic className="w-5 h-5" />
            </button>
          ) : voiceState === 'idle' ? (
            <button
              type="submit"
              disabled={sending || uploadProgress !== null}
              aria-label="Send message"
              className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white flex items-center justify-center gap-1.5 text-sm font-semibold transition-colors shrink-0"
            >
              <Send className="w-4 h-4" />
            </button>
          ) : null}
        </form>
      </div>
    </section>
  );
}
