import { useState } from 'react';
import { Hash, Users } from 'lucide-react';
import type { PresenceStatus } from '../types/chat';
import { getInitials } from '../utils/chatLogic';

interface AvatarProps {
  name: string;
  avatarUrl?: string | null;
  presence?: PresenceStatus;
  isChannel?: boolean;
  isDepartment?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg';
}

const SIZE_CLASSES: Record<NonNullable<AvatarProps['size']>, string> = {
  xs: 'h-7 w-7 text-[11px]',
  sm: 'h-9 w-9 text-xs',
  md: 'h-11 w-11 text-sm',
  lg: 'h-14 w-14 text-base',
};

const PRESENCE_DOT: Record<PresenceStatus, string> = {
  online: 'bg-emerald-500',
  away: 'bg-amber-500',
  busy: 'bg-rose-500',
  offline: 'bg-slate-400 dark:bg-slate-600',
};

const PRESENCE_LABEL: Record<PresenceStatus, string> = {
  online: 'Online',
  away: 'Away',
  busy: 'Busy',
  offline: 'Offline',
};

export function Avatar({
  name,
  avatarUrl,
  presence,
  isChannel = false,
  isDepartment = false,
  size = 'md',
}: AvatarProps) {
  const [imgFailed, setImgFailed] = useState(false);

  if (isChannel) {
    return (
      <div
        className={`${SIZE_CLASSES[size]} shrink-0 rounded-xl flex items-center justify-center bg-emerald-50 text-emerald-700 border border-emerald-200/80 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800/60 font-semibold`}
      >
        {isDepartment ? (
          <Hash className="w-4 h-4" aria-hidden="true" />
        ) : (
          <Users className="w-4 h-4" aria-hidden="true" />
        )}
      </div>
    );
  }

  return (
    <div className={`relative shrink-0 ${SIZE_CLASSES[size]}`}>
      {avatarUrl && !imgFailed ? (
        <img
          src={avatarUrl}
          alt={name}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full rounded-full object-cover border border-slate-200 dark:border-slate-700"
        />
      ) : (
        <div className="h-full w-full rounded-full flex items-center justify-center bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-100 font-semibold border border-slate-300/60 dark:border-slate-600">
          {getInitials(name)}
        </div>
      )}
      {presence && (
        <span
          title={PRESENCE_LABEL[presence]}
          aria-label={`Status: ${PRESENCE_LABEL[presence]}`}
          className={`absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#111B21] ${PRESENCE_DOT[presence]}`}
        />
      )}
    </div>
  );
}
