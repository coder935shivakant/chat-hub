import { useEffect, useRef, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Check,
  CheckCheck,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Mic,
  Pencil,
  Pin,
  Reply,
  Search,
  SmilePlus,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { AttachmentItem, MemberUser, MessageItem } from '../types/chat';
import { fetchProtectedBlobUrl } from '../services/api';
import {
  buildMessageReferenceLink,
  formatDuration,
  formatFileSize,
  formatMessageTime,
} from '../utils/chatLogic';
import { Avatar } from './Avatar';

interface EmojiOption {
  emoji: string;
  label: string;
  category: 'work' | 'celebrate' | 'signals';
}

const EMOJI_CATALOG: EmojiOption[] = [
  { emoji: '👍', label: 'thumbs up approve yes', category: 'work' },
  { emoji: '✅', label: 'check done complete approved', category: 'work' },
  { emoji: '🚀', label: 'rocket launch ship deploy', category: 'celebrate' },
  { emoji: '👀', label: 'eyes looking reviewing', category: 'signals' },
  { emoji: '❤️', label: 'heart love thank you', category: 'celebrate' },
  { emoji: '🔥', label: 'fire hot awesome', category: 'celebrate' },
  { emoji: '🎉', label: 'party celebrate congrats', category: 'celebrate' },
  { emoji: '👏', label: 'clap applause bravo', category: 'celebrate' },
  { emoji: '🙌', label: 'raised hands hooray', category: 'celebrate' },
  { emoji: '💡', label: 'idea bulb suggestion', category: 'work' },
  { emoji: '⚡', label: 'fast quick urgent', category: 'signals' },
  { emoji: '📌', label: 'pin note important', category: 'work' },
  { emoji: '🛠️', label: 'tools fix engineering', category: 'work' },
  { emoji: '📦', label: 'package order inventory', category: 'work' },
  { emoji: '🚚', label: 'delivery dispatch logistics', category: 'work' },
  { emoji: '🛒', label: 'cart merchant store', category: 'work' },
  { emoji: '🤝', label: 'handshake deal agreed', category: 'work' },
  { emoji: '🫡', label: 'salute on it ack', category: 'signals' },
  { emoji: '💯', label: 'hundred perfect', category: 'celebrate' },
  { emoji: '⏳', label: 'hourglass waiting pending', category: 'signals' },
  { emoji: '⚠️', label: 'warning alert attention', category: 'signals' },
  { emoji: '❓', label: 'question clarify', category: 'signals' },
  { emoji: '🙏', label: 'thanks please grateful', category: 'signals' },
  { emoji: '👎', label: 'thumbs down no', category: 'signals' },
  { emoji: '😊', label: 'smile happy', category: 'celebrate' },
  { emoji: '🤩', label: 'star struck excited', category: 'celebrate' },
  { emoji: '🤔', label: 'thinking consider', category: 'signals' },
  { emoji: '🧠', label: 'brain smart', category: 'work' },
];

const QUICK_REACTIONS = ['👍', '✅', '🚀', '👀', '❤️', '🎉'];

interface ProtectedAttachmentCardProps {
  attachment: AttachmentItem;
  token: string;
}

function ProtectedAttachmentCard({ attachment, token }: ProtectedAttachmentCardProps) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<1 | 1.5 | 2>(1);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const isImage = attachment.mimeType.startsWith('image/');
  const isAudio = attachment.mimeType.startsWith('audio/');
  const isSheet =
    attachment.mimeType.includes('csv') ||
    attachment.mimeType.includes('excel') ||
    attachment.mimeType.includes('spreadsheet');

  useEffect(() => {
    if (!isImage && !isAudio) return;
    let active = true;
    let createdUrl: string | null = null;
    fetchProtectedBlobUrl(attachment.url, token)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setBlobUrl(url);
      })
      .catch(() => {
        if (active) setLoadError(true);
      });

    return () => {
      active = false;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [attachment.url, isAudio, isImage, token]);

  const handleDownload = async () => {
    try {
      const url = blobUrl || (await fetchProtectedBlobUrl(attachment.url, token));
      const a = document.createElement('a');
      a.href = url;
      a.download = attachment.originalName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (!blobUrl) URL.revokeObjectURL(url);
    } catch {
      setLoadError(true);
    }
  };

  if (isImage) {
    return (
      <div className="mt-1.5 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900">
        {blobUrl && !loadError ? (
          <img
            src={blobUrl}
            alt={attachment.originalName}
            className="max-h-64 w-auto object-cover"
          />
        ) : (
          <div className="px-4 py-6 text-xs text-slate-500 dark:text-slate-400">
            {loadError ? 'Image unavailable' : 'Loading preview...'}
          </div>
        )}
        <div className="px-3 py-1.5 flex items-center justify-between gap-2 bg-white/90 dark:bg-[#111B21]/90 text-[11px]">
          <span className="truncate text-slate-700 dark:text-slate-300">
            {attachment.originalName}
          </span>
          <button
            type="button"
            onClick={handleDownload}
            aria-label={`Download ${attachment.originalName}`}
            className="text-emerald-700 dark:text-emerald-400 hover:underline shrink-0 flex items-center gap-1"
          >
            <Download className="w-3 h-3" />
            <span>Save</span>
          </button>
        </div>
      </div>
    );
  }

  if (isAudio) {
    const cyclePlaybackRate = () => {
      const nextRate: 1 | 1.5 | 2 =
        playbackRate === 1 ? 1.5 : playbackRate === 1.5 ? 2 : 1;
      setPlaybackRate(nextRate);
      if (audioRef.current) {
        audioRef.current.playbackRate = nextRate;
      }
    };

    return (
      <div className="mt-1.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-[#111B21]/80 flex items-center gap-2.5">
        <div className="h-8 w-8 rounded-full bg-emerald-700 text-white flex items-center justify-center shrink-0">
          <Mic className="w-4 h-4" />
        </div>
        <div className="flex-1 min-w-[190px] space-y-1">
          {blobUrl ? (
            <audio
              ref={audioRef}
              controls
              preload="metadata"
              src={blobUrl}
              onLoadedMetadata={() => {
                if (audioRef.current) {
                  audioRef.current.playbackRate = playbackRate;
                }
              }}
              aria-label={`Voice note ${attachment.originalName}`}
              className="h-8 w-full"
            />
          ) : (
            <span className="text-xs text-slate-500">
              {loadError ? 'Voice note unavailable' : 'Loading voice note...'}
            </span>
          )}
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>
              Voice note{attachment.durationSec ? ` · ${formatDuration(attachment.durationSec)}` : ''} ·{' '}
              {formatFileSize(attachment.sizeBytes)}
            </span>
            <div className="inline-flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={cyclePlaybackRate}
                aria-label={`Playback speed ${playbackRate}x`}
                title="Change playback speed"
                className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-mono font-semibold"
              >
                {playbackRate}x
              </button>
              <button
                type="button"
                onClick={handleDownload}
                aria-label={`Download ${attachment.originalName}`}
                className="text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 font-sans font-medium"
              >
                <Download className="w-3 h-3" />
                <span>Save</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-1.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white/80 dark:bg-[#111B21]/80 flex items-center justify-between gap-3">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="h-9 w-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
          {isSheet ? (
            <FileSpreadsheet className="w-4 h-4" />
          ) : (
            <FileText className="w-4 h-4" />
          )}
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
            {attachment.originalName}
          </p>
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            {formatFileSize(attachment.sizeBytes)}
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={handleDownload}
        aria-label={`Download ${attachment.originalName}`}
        className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 flex items-center gap-1 shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Download</span>
      </button>
    </div>
  );
}

interface MessageBubbleProps {
  token: string;
  message: MessageItem;
  currentUser: MemberUser;
  isGroup: boolean;
  isHighlighted?: boolean;
  onReply: (message: MessageItem) => void;
  onJumpToMessage: (messageId: string) => void;
  onEdit: (messageId: string, newBody: string) => Promise<void>;
  onDelete: (messageId: string) => void;
  onPin: (messageId: string) => void;
  onToggleActionItem: (messageId: string, toggleComplete?: boolean) => void;
  onToggleSave?: (messageId: string) => void;
  onReaction: (messageId: string, emoji: string) => void;
  onCopyReference: (link: string) => void;
}

function renderFormattedBody(body: string) {
  const tokens = body.split(/(https?:\/\/[^\s]+|@[a-zA-Z0-9._-]{2,32})/g);
  return tokens.map((part, idx) => {
    if (/^https?:\/\//i.test(part)) {
      return (
        <a
          key={idx}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-emerald-600/60 text-emerald-700 dark:text-emerald-300 hover:text-emerald-800 break-all"
        >
          {part}
        </a>
      );
    }
    if (/^@[a-zA-Z0-9._-]{2,32}$/.test(part)) {
      return (
        <span
          key={idx}
          className="font-semibold text-emerald-800 dark:text-emerald-300"
        >
          {part}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function MessageBubble({
  token,
  message,
  currentUser,
  isGroup,
  isHighlighted = false,
  onReply,
  onJumpToMessage,
  onEdit,
  onDelete,
  onPin,
  onToggleActionItem,
  onToggleSave,
  onReaction,
  onCopyReference,
}: MessageBubbleProps) {
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.body);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [emojiSearch, setEmojiSearch] = useState('');
  const [emojiCategory, setEmojiCategory] = useState<
    'all' | 'work' | 'celebrate' | 'signals'
  >('all');
  const pickerContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!showEmojiPicker) return;
    const handlePointerDown = (evt: MouseEvent) => {
      if (
        pickerContainerRef.current &&
        !pickerContainerRef.current.contains(evt.target as Node)
      ) {
        setShowEmojiPicker(false);
      }
    };
    const handleKeyDown = (evt: globalThis.KeyboardEvent) => {
      if (evt.key === 'Escape') {
        setShowEmojiPicker(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [showEmojiPicker]);

  if (message.messageType === 'system') {
    return (
      <div className="flex justify-center my-2">
        <span className="text-xs text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-[#18242B] px-3 py-1 rounded-lg border border-slate-200/70 dark:border-slate-800">
          {message.body}
        </span>
      </div>
    );
  }

  const isOwn = message.senderId === currentUser.id;
  const canDelete = isOwn || currentUser.role === 'Admin';
  const canEdit = isOwn && !message.deletedAt && message.messageType === 'text';

  const handleSaveEdit = async () => {
    if (!editDraft.trim()) return;
    await onEdit(message.id, editDraft.trim());
    setEditing(false);
  };

  return (
    <div
      id={`msg-${message.id}`}
      data-testid="message-row"
      className={`group flex gap-2.5 ${isOwn ? 'justify-end' : 'justify-start'} ${
        isHighlighted
          ? 'ring-2 ring-emerald-500/60 rounded-2xl p-1 -m-1 bg-emerald-50/40 dark:bg-emerald-950/20'
          : ''
      }`}
    >
      {!isOwn && isGroup && (
        <div className="pt-1 shrink-0">
          <Avatar
            name={message.senderName}
            avatarUrl={message.senderAvatarUrl}
            size="xs"
          />
        </div>
      )}

      <div className={`max-w-[84%] sm:max-w-[70%] flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}>
        <div
          className={`relative rounded-2xl px-3.5 py-2.5 border transition-colors ${
            isOwn
              ? 'bg-emerald-50 dark:bg-[#13382E] border-emerald-200/80 dark:border-emerald-800/60 text-slate-900 dark:text-slate-100 rounded-tr-sm'
              : 'bg-white dark:bg-[#18242B] border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 rounded-tl-sm'
          }`}
        >
          {!isOwn && isGroup && (
            <div className="flex items-center gap-1.5 text-xs mb-1">
              <span className="font-semibold text-emerald-800 dark:text-emerald-300">
                {message.senderName}
              </span>
              <span className="text-slate-400" aria-hidden="true">
                ·
              </span>
              <span className="text-slate-500 dark:text-slate-400">
                {message.senderRole}
              </span>
            </div>
          )}

          {message.replyTo && (
            <button
              type="button"
              onClick={() => onJumpToMessage(message.replyTo!.id)}
              className="w-full text-left mb-2 px-2.5 py-1.5 rounded-lg bg-slate-100/80 dark:bg-[#111B21]/70 border border-slate-200/80 dark:border-slate-700/80 text-xs hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
            >
              <p className="font-semibold text-emerald-700 dark:text-emerald-400 truncate">
                {message.replyTo.senderName}
              </p>
              <p className="text-slate-600 dark:text-slate-300 truncate">
                {message.replyTo.deletedAt
                  ? 'Deleted message'
                  : message.replyTo.body || 'Attachment'}
              </p>
            </button>
          )}

          {message.deletedAt ? (
            <p className="text-xs italic text-slate-500 dark:text-slate-400">
              This message was deleted.
            </p>
          ) : editing ? (
            <div className="space-y-2 min-w-[220px]">
              <textarea
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                rows={2}
                aria-label="Edit message text"
                className="w-full p-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#111B21] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    setEditDraft(message.body);
                  }}
                  className="px-2.5 py-1 rounded-lg text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveEdit}
                  className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-emerald-700 text-white hover:bg-emerald-800"
                >
                  Save
                </button>
              </div>
            </div>
          ) : (
            <>
              {message.body && (
                <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                  {renderFormattedBody(message.body)}
                </p>
              )}

              {message.attachments.map((att) => (
                <ProtectedAttachmentCard
                  key={att.id}
                  attachment={att}
                  token={token}
                />
              ))}

              {message.linkPreviews.map((preview) => (
                <a
                  key={preview.url}
                  href={preview.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 block p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#111B21] hover:border-emerald-500/60 transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 truncate">
                      {preview.title}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {preview.snippet}
                  </p>
                </a>
              ))}
            </>
          )}

          <div className="mt-1.5 flex items-center justify-end gap-2 flex-wrap text-[11px] text-slate-500 dark:text-slate-400">
            {message.isPinned && (
              <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                <Pin className="w-3 h-3" />
                <span>Pinned</span>
              </span>
            )}
            {message.isActionItem && (
              <button
                type="button"
                onClick={() => onToggleActionItem(message.id, true)}
                className={`inline-flex items-center gap-1 font-medium hover:underline ${
                  message.actionCompleted
                    ? 'text-emerald-700 dark:text-emerald-400 line-through'
                    : 'text-amber-700 dark:text-amber-300'
                }`}
              >
                {message.actionCompleted ? (
                  <CheckSquare className="w-3 h-3" />
                ) : (
                  <Square className="w-3 h-3" />
                )}
                <span>{message.actionCompleted ? 'Done' : 'Action Item'}</span>
              </button>
            )}
            {message.isSavedByMe && (
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                <BookmarkCheck className="w-3 h-3" />
                <span>Saved{message.savedTag ? ` · ${message.savedTag}` : ''}</span>
              </span>
            )}
            {message.editedAt && <span>(edited)</span>}
            <span className="font-mono tabular-nums">
              {formatMessageTime(message.createdAt)}
            </span>
            {isOwn && !message.deletedAt && (
              <span
                title={
                  message.readStatus === 'seen'
                    ? 'Seen'
                    : message.readStatus === 'delivered'
                      ? 'Delivered'
                      : 'Sent'
                }
                aria-label={`Receipt: ${message.readStatus}`}
                className="inline-flex items-center"
              >
                {message.readStatus === 'seen' ? (
                  <CheckCheck className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                ) : message.readStatus === 'delivered' ? (
                  <CheckCheck className="w-3.5 h-3.5 text-slate-400" />
                ) : (
                  <Check className="w-3.5 h-3.5 text-slate-400" />
                )}
              </span>
            )}
          </div>
        </div>

        {message.reactions.length > 0 && (
          <div className="flex flex-wrap items-center gap-1 mt-1 px-1">
            {message.reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                onClick={() => onReaction(message.id, r.emoji)}
                className={`px-2 py-0.5 rounded-lg text-xs border transition-colors font-mono tabular-nums ${
                  r.reactedByMe
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-200'
                    : 'bg-white dark:bg-[#18242B] border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {r.emoji} {r.count}
              </button>
            ))}
          </div>
        )}

        {!message.deletedAt && (
          <div
            ref={pickerContainerRef}
            className={`relative flex items-center gap-0.5 mt-1 transition-opacity ${
              showEmojiPicker
                ? 'opacity-100'
                : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100'
            }`}
          >
            <button
              type="button"
              onClick={() => onReply(message)}
              aria-label={`Reply to ${message.senderName}`}
              title="Reply"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Reply className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setShowEmojiPicker((v) => !v);
                setEmojiSearch('');
              }}
              aria-label={`React to message from ${message.senderName}`}
              aria-expanded={showEmojiPicker}
              title="Add reaction"
              className={`p-1.5 rounded-lg transition-colors ${
                showEmojiPicker
                  ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300'
                  : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <SmilePlus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onPin(message.id)}
              aria-label={message.isPinned ? 'Unpin message' : 'Pin message'}
              title={message.isPinned ? 'Unpin' : 'Pin'}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Pin className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onToggleActionItem(message.id, false)}
              aria-label="Mark as action item"
              title="Mark as Action Item"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <CheckSquare className="w-3.5 h-3.5" />
            </button>
            {onToggleSave && (
              <button
                type="button"
                onClick={() => onToggleSave(message.id)}
                aria-label={message.isSavedByMe ? 'Remove saved message' : 'Save message'}
                title={message.isSavedByMe ? 'Saved — click to remove' : 'Save message'}
                className={`p-1.5 rounded-lg transition-colors ${
                  message.isSavedByMe
                    ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/60'
                    : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {message.isSavedByMe ? (
                  <BookmarkCheck className="w-3.5 h-3.5" />
                ) : (
                  <Bookmark className="w-3.5 h-3.5" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onCopyReference(
                  buildMessageReferenceLink(message.conversationId, message.id),
                )
              }
              aria-label="Copy message reference link"
              title="Copy message reference"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => {
                  setEditDraft(message.body);
                  setEditing(true);
                }}
                aria-label="Edit message"
                title="Edit"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}
            {canDelete && (
              <button
                type="button"
                onClick={() => onDelete(message.id)}
                aria-label="Delete message"
                title="Delete"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}

            {showEmojiPicker && (
              <div
                role="dialog"
                aria-label="Emoji reaction picker"
                className={`absolute bottom-9 ${
                  isOwn ? 'right-0' : 'left-0'
                } z-30 w-64 p-2.5 rounded-2xl bg-white dark:bg-[#18242B] border border-slate-200 dark:border-slate-700 shadow-xl space-y-2`}
              >
                {/* Quick row */}
                <div className="flex items-center justify-between gap-1 pb-2 border-b border-slate-100 dark:border-slate-800">
                  {QUICK_REACTIONS.map((emoji) => {
                    const active = message.reactions.some(
                      (r) => r.emoji === emoji && r.reactedByMe,
                    );
                    return (
                      <button
                        key={emoji}
                        type="button"
                        aria-label={`Quick react ${emoji}`}
                        onClick={() => {
                          onReaction(message.id, emoji);
                          setShowEmojiPicker(false);
                        }}
                        className={`h-8 w-8 rounded-lg flex items-center justify-center text-base transition-colors ${
                          active
                            ? 'bg-emerald-100 dark:bg-emerald-950 ring-1 ring-emerald-400 dark:ring-emerald-700'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {emoji}
                      </button>
                    );
                  })}
                </div>

                {/* Search box */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={emojiSearch}
                    onChange={(e) => setEmojiSearch(e.target.value)}
                    placeholder="Search emoji..."
                    aria-label="Search reaction emoji"
                    className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-100 dark:bg-[#111B21] text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600 [&::-webkit-search-cancel-button]:hidden"
                  />
                  {emojiSearch && (
                    <button
                      type="button"
                      onClick={() => setEmojiSearch('')}
                      aria-label="Clear emoji search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                {/* Category tabs */}
                <div className="grid grid-cols-4 gap-1 text-[11px] font-medium">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'work', label: 'Work' },
                      { id: 'celebrate', label: 'Praise' },
                      { id: 'signals', label: 'Signals' },
                    ] as const
                  ).map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setEmojiCategory(cat.id)}
                      className={`py-1 rounded-md transition-colors ${
                        emojiCategory === cat.id
                          ? 'bg-emerald-700 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>

                {/* Emoji grid */}
                <div className="grid grid-cols-7 gap-1 max-h-36 overflow-y-auto chat-scroll">
                  {EMOJI_CATALOG.filter((item) => {
                    const catOk =
                      emojiCategory === 'all' || item.category === emojiCategory;
                    const q = emojiSearch.trim().toLowerCase();
                    const qOk =
                      !q ||
                      item.label.includes(q) ||
                      item.emoji.includes(q);
                    return catOk && qOk;
                  }).map((item) => {
                    const active = message.reactions.some(
                      (r) => r.emoji === item.emoji && r.reactedByMe,
                    );
                    return (
                      <button
                        key={item.emoji}
                        type="button"
                        title={item.label}
                        aria-label={`React with ${item.emoji}`}
                        onClick={() => {
                          onReaction(message.id, item.emoji);
                          setShowEmojiPicker(false);
                        }}
                        className={`h-8 w-8 rounded-lg flex items-center justify-center text-base transition-colors ${
                          active
                            ? 'bg-emerald-100 dark:bg-emerald-950 ring-1 ring-emerald-400 dark:ring-emerald-700'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {item.emoji}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
