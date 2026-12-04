import { useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, KeyRound, ShieldAlert, ShieldCheck, UserCheck } from 'lucide-react';
import type {
  AuthorizedMemberRecord,
  DepartmentName,
  InviteCodeRecord,
  MemberUser,
  UserRole,
} from '../types/chat';
import { api } from '../services/api';
import { Avatar } from './Avatar';

interface AdminPanelProps {
  token: string;
  currentUser: MemberUser;
  members: MemberUser[];
  onRefreshMembers: () => Promise<void>;
  onToast: (text: string) => void;
}

const DEPARTMENTS: DepartmentName[] = [
  'Tech / Development',
  'Operations',
  'Sales & Merchant Ops',
  'Customer Support',
  'Leadership',
];

const ASSIGNABLE_ROLES: UserRole[] = [
  'Developer',
  'Operations',
  'Merchant Ops',
  'Support',
  'Leadership',
];

export function AdminPanel({
  token,
  currentUser,
  members,
  onRefreshMembers,
  onToast,
}: AdminPanelProps) {
  const [invites, setInvites] = useState<InviteCodeRecord[]>([]);
  const [authorizedMembers, setAuthorizedMembers] = useState<AuthorizedMemberRecord[]>([]);
  const [wlName, setWlName] = useState('');
  const [wlEmail, setWlEmail] = useState('');
  const [wlPhone, setWlPhone] = useState('');
  const [wlDept, setWlDept] = useState<string>('Tech / Development');
  const [wlRole, setWlRole] = useState<UserRole>('Developer');
  const [addingWhitelist, setAddingWhitelist] = useState(false);

  const [dept, setDept] = useState<string>('Tech / Development');
  const [role, setRole] = useState<UserRole>('Developer');
  const [maxUses, setMaxUses] = useState(10);
  const [creatingInvite, setCreatingInvite] = useState(false);

  const loadGovernance = async () => {
    try {
      const [invRes, authRes] = await Promise.all([
        api.adminGetInvites(token),
        api.adminGetAuthorizedMembers(token),
      ]);
      setInvites(invRes.invites);
      setAuthorizedMembers(authRes.authorizedMembers);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    void loadGovernance();
  }, [token]);

  const pendingMembers = members.filter((m) => m.accountStatus === 'pending');
  const allOthers = members.filter((m) => m.accountStatus !== 'pending');

  const handleMemberStatus = async (
    memberId: string,
    accountStatus: 'active' | 'suspended',
  ) => {
    try {
      await api.adminUpdateMember(token, memberId, { accountStatus });
      await onRefreshMembers();
      onToast(
        accountStatus === 'active'
          ? 'Member approved and added to MyBAZAARIO channels.'
          : 'Member access suspended.',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const handleAddWhitelist = async (e: FormEvent) => {
    e.preventDefault();
    setAddingWhitelist(true);
    try {
      await api.adminAddAuthorizedMember(token, {
        name: wlName.trim() || undefined,
        email: wlEmail.trim() || undefined,
        phone: wlPhone.trim() || undefined,
        department: wlDept,
        role: wlRole,
      });
      setWlName('');
      setWlEmail('');
      setWlPhone('');
      await loadGovernance();
      onToast('Team member added to OTP whitelist.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to whitelist member');
    } finally {
      setAddingWhitelist(false);
    }
  };

  const handleToggleWhitelistStatus = async (
    id: string,
    nextStatus: 'active' | 'revoked',
  ) => {
    try {
      await api.adminSetAuthorizedMemberStatus(token, id, nextStatus);
      await loadGovernance();
      onToast(
        nextStatus === 'active'
          ? 'Whitelist access restored.'
          : 'Whitelist access revoked.',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleCreateInvite = async (e: FormEvent) => {
    e.preventDefault();
    setCreatingInvite(true);
    try {
      await api.adminCreateInvite(token, { department: dept, role, maxUses });
      await loadGovernance();
      onToast('New MyBAZAARIO invite code generated.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to create invite');
    } finally {
      setCreatingInvite(false);
    }
  };

  return (
    <div className="flex-1 h-full overflow-y-auto chat-scroll bg-slate-50 dark:bg-[#0B1215] p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
            Admin Access &amp; Governance
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Manage authorized MyBAZAARIO emails &amp; +91 mobile numbers for OTP
            login, approve requests, and issue invite codes
          </p>
        </div>

        {/* Authorized Members Whitelist */}
        <section className="p-5 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Authorized Members Whitelist ({authorizedMembers.length})
            </h2>
          </div>

          <form
            onSubmit={handleAddWhitelist}
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Name
              </label>
              <input
                type="text"
                value={wlName}
                onChange={(e) => setWlName(e.target.value)}
                placeholder="e.g. Kabir Rao"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Company Email
              </label>
              <input
                type="email"
                value={wlEmail}
                onChange={(e) => setWlEmail(e.target.value)}
                placeholder="name@mybazaario.com"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Mobile (+91)
              </label>
              <input
                type="tel"
                value={wlPhone}
                onChange={(e) => setWlPhone(e.target.value)}
                placeholder="+91 9820100007"
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Department
              </label>
              <select
                value={wlDept}
                onChange={(e) => setWlDept(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
              >
                {DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Role
              </label>
              <select
                value={wlRole}
                onChange={(e) => setWlRole(e.target.value as UserRole)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
              >
                {ASSIGNABLE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              disabled={addingWhitelist || (!wlEmail.trim() && !wlPhone.trim())}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-xs font-semibold transition-colors whitespace-nowrap"
            >
              {addingWhitelist ? 'Adding...' : 'Whitelist Member'}
            </button>
          </form>

          {authorizedMembers.length > 0 && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 pt-2 max-h-64 overflow-y-auto chat-scroll">
              {authorizedMembers.map((entry) => (
                <div
                  key={entry.id}
                  className="py-2.5 flex items-center justify-between gap-4 text-xs flex-wrap"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 dark:text-white">
                      {entry.name || 'Team Member'}{' '}
                      <span className="font-normal text-slate-500 dark:text-slate-400">
                        · {entry.role} · {entry.department}
                      </span>
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                      {[entry.email, entry.phone].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[11px] font-semibold ${
                        entry.status === 'active'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {entry.status === 'active' ? 'Authorized' : 'Revoked'}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleWhitelistStatus(
                          entry.id,
                          entry.status === 'active' ? 'revoked' : 'active',
                        )
                      }
                      className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      {entry.status === 'active' ? 'Revoke' : 'Restore'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Invite Code Generator */}
        <section className="p-5 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Generate Company Invite Code
            </h2>
          </div>

          <form
            onSubmit={handleCreateInvite}
            className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Department
              </label>
              <select
                value={dept}
                onChange={(e) => setDept(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
              >
                {DEPARTMENTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Default Role
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as UserRole)}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
              >
                {ASSIGNABLE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                Max Uses
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={maxUses}
                onChange={(e) => setMaxUses(Number(e.target.value))}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs font-mono text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              disabled={creatingInvite}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold transition-colors"
            >
              {creatingInvite ? 'Generating...' : 'Create Invite Code'}
            </button>
          </form>

          {invites.length > 0 && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 border-t border-slate-100 dark:border-slate-800 pt-2">
              {invites.map((inv) => (
                <div
                  key={inv.code}
                  className="py-2.5 flex items-center justify-between gap-4 text-xs"
                >
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="font-mono font-bold text-slate-900 dark:text-white">
                      {inv.code}
                    </span>
                    <span className="text-slate-500 dark:text-slate-400">
                      {inv.role} · {inv.department} · {inv.usesCount}/{inv.maxUses} used
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(inv.code).catch(() => {});
                      onToast(`Copied invite code ${inv.code}`);
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1 text-slate-700 dark:text-slate-200"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Copy</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Pending Member Approvals */}
        <section className="p-5 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-amber-600" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Pending Approval Queue ({pendingMembers.length})
            </h2>
          </div>

          {pendingMembers.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No pending @mybazaario.com access requests.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">
              {pendingMembers.map((m) => (
                <li
                  key={m.id}
                  className="py-3 flex items-center justify-between gap-4 flex-wrap"
                >
                  <div className="flex items-center gap-3">
                    <Avatar name={m.name} avatarUrl={m.avatarUrl} size="sm" />
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        {m.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {m.email} · {m.role} · {m.department}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleMemberStatus(m.id, 'active')}
                      className="min-h-[36px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMemberStatus(m.id, 'suspended')}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-semibold"
                    >
                      Decline
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Active & Suspended Roster */}
        <section className="p-5 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-slate-600 dark:text-slate-300" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Workspace Member Access ({allOthers.length})
            </h2>
          </div>

          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {allOthers.map((m) => (
              <li
                key={m.id}
                className="py-3 flex items-center justify-between gap-4 flex-wrap"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    name={m.name}
                    avatarUrl={m.avatarUrl}
                    presence={m.presence}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {m.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      {m.email} · {m.role} · {m.department} ·{' '}
                      <span
                        className={
                          m.accountStatus === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-rose-600 font-medium'
                        }
                      >
                        {m.accountStatus}
                      </span>
                    </p>
                  </div>
                </div>

                {m.id !== currentUser.id && (
                  <button
                    type="button"
                    onClick={() =>
                      handleMemberStatus(
                        m.id,
                        m.accountStatus === 'active' ? 'suspended' : 'active',
                      )
                    }
                    className="min-h-[34px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {m.accountStatus === 'active' ? 'Suspend' : 'Reactivate'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
