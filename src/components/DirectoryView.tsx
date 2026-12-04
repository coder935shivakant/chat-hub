import { useState, type FormEvent } from 'react';
import { LogOut, MessageSquare, Search, UserPlus } from 'lucide-react';
import type { MemberUser, PresenceStatus } from '../types/chat';
import { Avatar } from './Avatar';

interface DirectoryViewProps {
  currentUser: MemberUser;
  members: MemberUser[];
  onStartDirectChat: (memberId: string) => void;
  onSaveAsContact?: (member: MemberUser) => void;
  onUpdateMyStatus: (payload: {
    presence: PresenceStatus;
    customStatus: string;
  }) => Promise<void>;
  onSignOut: () => void;
}

const PRESENCE_OPTIONS: Array<{ value: PresenceStatus; label: string }> = [
  { value: 'online', label: 'Online' },
  { value: 'away', label: 'Away' },
  { value: 'busy', label: 'Busy' },
];

const QUICK_STATUSES = [
  'In Sprint',
  'On Field Visit',
  'In a Call',
  'Reviewing Merchant KYC',
  'Focus Mode',
];

export function DirectoryView({
  currentUser,
  members,
  onStartDirectChat,
  onSaveAsContact,
  onUpdateMyStatus,
  onSignOut,
}: DirectoryViewProps) {
  const [query, setQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('All');
  const [presence, setPresence] = useState<PresenceStatus>(currentUser.presence);
  const [customStatus, setCustomStatus] = useState(currentUser.customStatus);
  const [saving, setSaving] = useState(false);

  const activeMembers = members.filter((m) => m.accountStatus === 'active');
  const departments = [
    'All',
    ...Array.from(new Set(activeMembers.map((m) => m.department))),
  ];

  const filtered = activeMembers.filter((m) => {
    if (deptFilter !== 'All' && m.department !== deptFilter) return false;
    if (!query.trim()) return true;
    const q = query.toLowerCase();
    return (
      m.name.toLowerCase().includes(q) ||
      m.email.toLowerCase().includes(q) ||
      m.role.toLowerCase().includes(q) ||
      m.department.toLowerCase().includes(q) ||
      m.customStatus.toLowerCase().includes(q)
    );
  });

  const handleSaveStatus = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onUpdateMyStatus({ presence, customStatus });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 h-full overflow-y-auto chat-scroll bg-slate-50 dark:bg-[#0B1215] p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              MyBAZAARIO Team Directory
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {activeMembers.length} active company members across departments
            </p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="self-start sm:self-auto min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111B21] hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-rose-700 dark:hover:text-rose-300 flex items-center gap-1.5 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign out</span>
          </button>
        </div>

        {/* My Status Card */}
        <form
          onSubmit={handleSaveStatus}
          className="p-5 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 space-y-4"
        >
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <div className="flex items-center gap-3">
              <Avatar
                name={currentUser.name}
                avatarUrl={currentUser.avatarUrl}
                presence={presence}
                size="md"
              />
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Your Availability & Status
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {currentUser.email} · {currentUser.role}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 bg-slate-100 dark:bg-[#18242B] p-1 rounded-xl">
              {PRESENCE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setPresence(opt.value)}
                  className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                    presence === opt.value
                      ? 'bg-white dark:bg-[#111B21] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={customStatus}
              onChange={(e) => setCustomStatus(e.target.value)}
              maxLength={80}
              aria-label="Custom status text"
              placeholder="Set a custom status (e.g. In Sprint, On Field Visit, In a Call)"
              className="flex-1 min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
            <button
              type="submit"
              disabled={saving}
              className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              {saving ? 'Updating...' : 'Update Status'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-500 dark:text-slate-400">Quick presets:</span>
            {QUICK_STATUSES.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setCustomStatus(preset)}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#18242B] hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 transition-colors"
              >
                {preset}
              </button>
            ))}
          </div>
        </form>

        {/* Directory Search & Filter */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search teammates by name, role, status, or department..."
              className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111B21] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>
          <select
            aria-label="Filter by department"
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111B21] text-sm text-slate-900 dark:text-white"
          >
            {departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>

        {/* Member Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((member) => (
            <div
              key={member.id}
              className="p-4 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <Avatar
                  name={member.name}
                  avatarUrl={member.avatarUrl}
                  presence={member.presence}
                  size="lg"
                />
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {member.name}
                    {member.id === currentUser.id ? ' (You)' : ''}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                    {member.role} · {member.department}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {member.customStatus || `${member.presence} · ${member.email}`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {onSaveAsContact && (
                  <button
                    type="button"
                    onClick={() => onSaveAsContact(member)}
                    aria-label={`Save ${member.name} to contacts`}
                    title="Save to Contacts"
                    className="min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#18242B] hover:border-emerald-500/60 text-slate-700 dark:text-slate-200 text-xs font-medium flex items-center gap-1.5 transition-colors"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Save</span>
                  </button>
                )}
                {member.id !== currentUser.id && (
                  <button
                    type="button"
                    onClick={() => onStartDirectChat(member.id)}
                    aria-label={`Message ${member.name}`}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Message</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
