import { useState, type FormEvent } from 'react';
import { Hash, MessageSquare, X } from 'lucide-react';
import type { DepartmentName, MemberUser } from '../types/chat';
import { Avatar } from './Avatar';

interface NewChatModalProps {
  currentUser: MemberUser;
  members: MemberUser[];
  onClose: () => void;
  onStartDirectChat: (peerId: string) => Promise<void>;
  onCreateChannel: (payload: {
    type: 'group' | 'department';
    name: string;
    description: string;
    department: string;
    memberIds: string[];
  }) => Promise<void>;
}

const DEPARTMENTS: DepartmentName[] = [
  'Tech / Development',
  'Operations',
  'Sales & Merchant Ops',
  'Customer Support',
  'Leadership',
];

export function NewChatModal({
  currentUser,
  members,
  onClose,
  onStartDirectChat,
  onCreateChannel,
}: NewChatModalProps) {
  const [tab, setTab] = useState<'direct' | 'channel'>('direct');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [department, setDepartment] = useState<string>('Tech / Development');
  const [channelType, setChannelType] = useState<'group' | 'department'>('group');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const peers = members.filter(
    (m) => m.accountStatus === 'active' && m.id !== currentUser.id,
  );

  const toggleMember = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleCreateChannel = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      await onCreateChannel({
        type: channelType,
        name: name.trim(),
        description: description.trim(),
        department,
        memberIds: selectedIds,
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="New conversation"
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Start Conversation
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#18242B] rounded-xl">
            <button
              type="button"
              onClick={() => setTab('direct')}
              className={`flex-1 min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                tab === 'direct'
                  ? 'bg-white dark:bg-[#111B21] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>Direct Message</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('channel')}
              className={`flex-1 min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                tab === 'channel'
                  ? 'bg-white dark:bg-[#111B21] text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Hash className="w-3.5 h-3.5" />
              <span>Team Channel</span>
            </button>
          </div>
        </div>

        {tab === 'direct' ? (
          <div className="max-h-80 overflow-y-auto chat-scroll p-3 space-y-1">
            {peers.map((peer) => (
              <button
                key={peer.id}
                type="button"
                onClick={async () => {
                  await onStartDirectChat(peer.id);
                  onClose();
                }}
                className="w-full p-2.5 rounded-xl hover:bg-slate-100 dark:hover:bg-[#18242B] flex items-center gap-3 text-left"
              >
                <Avatar
                  name={peer.name}
                  avatarUrl={peer.avatarUrl}
                  presence={peer.presence}
                  size="sm"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {peer.name}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {peer.role} · {peer.department}
                  </p>
                </div>
              </button>
            ))}
          </div>
        ) : (
          <form onSubmit={handleCreateChannel} className="p-5 space-y-4">
            <div>
              <label
                htmlFor="new-channel-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Channel name
              </label>
              <input
                id="new-channel-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. q4-festival-launch"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Type
                </label>
                <select
                  value={channelType}
                  onChange={(e) =>
                    setChannelType(e.target.value as 'group' | 'department')
                  }
                  className="w-full min-h-[40px] px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                >
                  <option value="group">Project Group</option>
                  <option value="department">Department Channel</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Department
                </label>
                <select
                  value={department}
                  onChange={(e) => setDepartment(e.target.value)}
                  className="w-full min-h-[40px] px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                >
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Purpose (optional)
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="What is this channel used for?"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white"
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Add teammates
              </span>
              <div className="max-h-36 overflow-y-auto chat-scroll border border-slate-200 dark:border-slate-700 rounded-xl divide-y divide-slate-100 dark:divide-slate-800">
                {peers.map((peer) => {
                  const checked = selectedIds.includes(peer.id);
                  return (
                    <label
                      key={peer.id}
                      className="flex items-center gap-2.5 px-3 py-2 cursor-pointer hover:bg-slate-50 dark:hover:bg-[#18242B] text-xs"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleMember(peer.id)}
                        className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                      />
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {peer.name}
                      </span>
                      <span className="text-slate-400 truncate">
                        · {peer.department}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
            >
              {submitting ? 'Creating channel...' : 'Create Team Channel'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
