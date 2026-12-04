import { useEffect, useState } from 'react';
import { CheckSquare, Pin, Square } from 'lucide-react';
import type { MessageItem } from '../types/chat';
import { api } from '../services/api';
import { formatMessageTime } from '../utils/chatLogic';

interface ActionItemsViewProps {
  token: string;
  onJumpToMessage: (conversationId: string, messageId: string) => void;
  onToggleComplete: (messageId: string) => Promise<void>;
}

export function ActionItemsView({
  token,
  onJumpToMessage,
  onToggleComplete,
}: ActionItemsViewProps) {
  const [items, setItems] = useState<Array<MessageItem & { conversationName: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'open' | 'pinned'>('all');

  const load = async () => {
    setLoading(true);
    try {
      const res = await api.getActionItems(token);
      setItems(res.items);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [token]);

  const filtered = items.filter((item) => {
    if (filter === 'open') return item.isActionItem && !item.actionCompleted;
    if (filter === 'pinned') return item.isPinned;
    return true;
  });

  return (
    <div className="flex-1 h-full overflow-y-auto chat-scroll bg-slate-50 dark:bg-[#0B1215] p-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Action Items & Pinned Decisions
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Track team tasks, sign-offs, and pinned announcements across channels
            </p>
          </div>

          <div className="flex items-center gap-1 bg-slate-200/70 dark:bg-[#18242B] p-1 rounded-xl">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'open', label: 'Open Actions' },
                { id: 'pinned', label: 'Pinned' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setFilter(t.id)}
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold transition-colors ${
                  filter === t.id
                    ? 'bg-white dark:bg-[#111B21] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">Loading items...</p>
        ) : filtered.length === 0 ? (
          <div className="p-10 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 text-center space-y-1">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No tracked items yet
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Pin any announcement or mark a message as an Action Item to see it here.
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {filtered.map((item) => (
              <li
                key={item.id}
                className="p-4 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4"
              >
                <div className="flex items-start gap-3 min-w-0">
                  {item.isActionItem && (
                    <button
                      type="button"
                      onClick={async () => {
                        await onToggleComplete(item.id);
                        await load();
                      }}
                      aria-label="Toggle action completion"
                      className="mt-0.5 text-emerald-700 dark:text-emerald-400 shrink-0"
                    >
                      {item.actionCompleted ? (
                        <CheckSquare className="w-5 h-5" />
                      ) : (
                        <Square className="w-5 h-5" />
                      )}
                    </button>
                  )}

                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {item.conversationName}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{item.senderName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">
                        {formatMessageTime(item.createdAt)}
                      </span>
                      {item.isPinned && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                            <Pin className="w-3 h-3" />
                            <span>Pinned</span>
                          </span>
                        </>
                      )}
                    </div>
                    <p
                      className={`text-sm leading-relaxed ${
                        item.actionCompleted
                          ? 'line-through text-slate-400'
                          : 'text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {item.body || 'Shared attachment'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onJumpToMessage(item.conversationId, item.id)}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 shrink-0"
                >
                  Open in chat
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
