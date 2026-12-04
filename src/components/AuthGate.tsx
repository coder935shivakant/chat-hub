import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  KeyRound,
  Lock,
  Mail,
  Moon,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sun,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AuthBootstrapStatus,
  DepartmentName,
  MemberUser,
  OtpChannel,
  UserRole,
} from '../types/chat';
import { ApiError, api } from '../services/api';
import {
  COUNTRY_CALLING_CODES,
  detectIdentifierKind,
  parseOtpPaste,
} from '../utils/chatLogic';
import { Avatar } from './Avatar';

interface AuthGateProps {
  bootstrap: AuthBootstrapStatus;
  darkMode: boolean;
  onToggleDark: () => void;
  onAuthenticated: (token: string, user: MemberUser) => void;
  pendingOnboarding?: { token: string; user: MemberUser } | null;
  onCancelOnboarding?: () => void;
}

const DEPARTMENTS: DepartmentName[] = [
  'Tech / Development',
  'Operations',
  'Sales & Merchant Ops',
  'Customer Support',
  'Leadership',
];

const ROLES: UserRole[] = [
  'Developer',
  'Operations',
  'Merchant Ops',
  'Support',
  'Leadership',
];

export function AuthGate({
  bootstrap,
  darkMode,
  onToggleDark,
  onAuthenticated,
  pendingOnboarding = null,
  onCancelOnboarding,
}: AuthGateProps) {
  const [authTab, setAuthTab] = useState<'otp' | 'password' | 'admin-claim'>('otp');
  const [step, setStep] = useState<'identifier' | 'otp' | 'onboarding'>(
    pendingOnboarding ? 'onboarding' : 'identifier',
  );

  // Dual OTP Step 1 state
  const [inputMode, setInputMode] = useState<'auto' | 'phone' | 'email'>('auto');
  const [countryCode, setCountryCode] = useState('+91');
  const [identifier, setIdentifier] = useState('');
  const [showInviteField, setShowInviteField] = useState(false);
  const [inviteCode, setInviteCode] = useState('');

  // Step 2 OTP state
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [sentMeta, setSentMeta] = useState<{
    channel: OtpChannel;
    normalizedIdentifier: string;
    maskedIdentifier: string;
    liveDelivered?: boolean;
    devConsoleLogged?: boolean;
    devOtpCode?: string;
  } | null>(null);
  const [resendSeconds, setResendSeconds] = useState(0);
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);

  // Password Login state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Step 3 First-Time Profile Setup / Onboarding state
  const [onboardingSession, setOnboardingSession] = useState<{
    token: string;
    user: MemberUser;
  } | null>(pendingOnboarding);
  const [displayName, setDisplayName] = useState(
    pendingOnboarding?.user.name ?? '',
  );
  const [onboardDept, setOnboardDept] = useState<string>(
    pendingOnboarding?.user.department || 'Tech / Development',
  );
  const [onboardRole, setOnboardRole] = useState<UserRole>(
    pendingOnboarding?.user.role || 'Developer',
  );
  const [avatarUrl, setAvatarUrl] = useState<string | null>(
    pendingOnboarding?.user.avatarUrl ?? null,
  );
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  // First-Run Admin Claim state
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPhone, setAdminPhone] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminDept, setAdminDept] = useState<string>('Leadership');

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  useEffect(() => {
    if (pendingOnboarding) {
      setOnboardingSession(pendingOnboarding);
      setDisplayName(pendingOnboarding.user.name || '');
      setOnboardDept(pendingOnboarding.user.department || 'Tech / Development');
      setOnboardRole(pendingOnboarding.user.role || 'Developer');
      setAvatarUrl(pendingOnboarding.user.avatarUrl ?? null);
      setStep('onboarding');
    }
  }, [pendingOnboarding]);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setResendSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendSeconds]);

  useEffect(() => {
    if (step === 'otp') {
      window.setTimeout(() => {
        otpInputRefs.current[0]?.focus();
      }, 60);
    }
  }, [step]);

  const detectedKind = detectIdentifierKind(identifier);
  const showCountrySelector =
    inputMode === 'phone' || (inputMode === 'auto' && detectedKind !== 'email');

  const handleRequestOtp = async (e?: FormEvent) => {
    e?.preventDefault();
    setError(null);
    setStatusNote(null);
    setLoading(true);

    try {
      const res = await api.sendOtp({
        identifier: identifier.trim(),
        mode: inputMode,
        countryCode,
        inviteCode: inviteCode.trim() || undefined,
      });
      setSentMeta({
        channel: res.channel,
        normalizedIdentifier: res.normalizedIdentifier,
        maskedIdentifier: res.maskedIdentifier,
        liveDelivered: res.liveDelivered,
        devConsoleLogged: res.devConsoleLogged,
        devOtpCode: res.devOtpCode,
      });
      setOtpDigits(['', '', '', '', '', '']);
      setResendSeconds(res.retryAfterSec || 30);
      setStep('otp');
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        if (err.retryAfterSec && err.retryAfterSec > 0) {
          setResendSeconds(err.retryAfterSec);
        }
      } else {
        setError('Unable to reach MyBAZAARIO authentication server.');
      }
    } finally {
      setLoading(false);
    }
  };

  const submitOtpVerification = async (code: string) => {
    if (!sentMeta) return;
    setError(null);
    setStatusNote(null);
    setLoading(true);

    try {
      const res = await api.verifyOtp({
        identifier: sentMeta.normalizedIdentifier,
        otp: code,
        mode: sentMeta.channel,
        countryCode,
        inviteCode: inviteCode.trim() || undefined,
      });
      if (res.needsOnboarding) {
        setOnboardingSession({ token: res.token, user: res.user });
        setDisplayName(res.user.name || '');
        setOnboardDept(res.user.department || 'Tech / Development');
        setOnboardRole(res.user.role || 'Developer');
        setAvatarUrl(res.user.avatarUrl ?? null);
        setStep('onboarding');
      } else {
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('OTP verification failed. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleOtpFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const code = otpDigits.join('');
    if (!/^\d{6}$/.test(code)) {
      setError('Enter all 6 digits of your verification code.');
      return;
    }
    await submitOtpVerification(code);
  };

  const handleOtpBoxChange = (index: number, rawValue: string) => {
    const cleaned = rawValue.replace(/\D/g, '');
    if (!cleaned) {
      setOtpDigits((prev) => {
        const next = [...prev];
        next[index] = '';
        return next;
      });
      return;
    }

    if (cleaned.length > 1) {
      const chars = parseOtpPaste(cleaned, 6).split('');
      setOtpDigits((prev) => {
        const next = [...prev];
        for (let i = 0; i < 6; i++) {
          if (chars[i] !== undefined) next[i] = chars[i];
        }
        return next;
      });
      const focusIdx = Math.min(chars.length - 1, 5);
      otpInputRefs.current[focusIdx]?.focus();
      return;
    }

    setOtpDigits((prev) => {
      const next = [...prev];
      next[index] = cleaned;
      return next;
    });
    if (index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (otpDigits[index]) {
        setOtpDigits((prev) => {
          const next = [...prev];
          next[index] = '';
          return next;
        });
      } else if (index > 0) {
        setOtpDigits((prev) => {
          const next = [...prev];
          next[index - 1] = '';
          return next;
        });
        otpInputRefs.current[index - 1]?.focus();
      }
      e.preventDefault();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const pasted = parseOtpPaste(e.clipboardData.getData('text'), 6);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length && i < 6; i++) {
      next[i] = pasted[i];
    }
    setOtpDigits(next);
    const focusIdx = Math.min(pasted.length - 1, 5);
    otpInputRefs.current[Math.max(0, focusIdx)]?.focus();
  };

  const handleAvatarFileSelect = async (file: File | undefined) => {
    if (!file || !onboardingSession) return;
    setError(null);
    setUploadingAvatar(true);
    try {
      const res = await api.uploadAvatar(onboardingSession.token, file);
      setAvatarUrl(res.avatarUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to upload photo.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleCompleteOnboarding = async (e: FormEvent) => {
    e.preventDefault();
    if (!onboardingSession) return;
    setError(null);
    setLoading(true);
    try {
      const res = await api.completeOnboarding(onboardingSession.token, {
        name: displayName.trim(),
        department: onboardDept,
        role: onboardingSession.user.role === 'Admin' ? 'Admin' : onboardRole,
        avatarUrl,
      });
      onAuthenticated(onboardingSession.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save profile.');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setStatusNote(null);
    setLoading(true);
    try {
      const res = await api.login({
        email: loginEmail.trim(),
        password: loginPassword,
      });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setLoading(false);
    }
  };

  const handleClaimAdmin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.register({
        name: adminName,
        email: adminEmail,
        phone: adminPhone.trim() || undefined,
        password: adminPassword,
        department: adminDept,
        role: 'Admin',
      });
      if (res.token) {
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create Admin account.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0B1215] text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="w-full border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111B21]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
            <div className="h-9 w-9 rounded-xl bg-emerald-700 text-white flex items-center justify-center font-bold text-sm tracking-tight">
              MB
            </div>
            <div>
              <span className="text-base sm:text-lg font-bold tracking-tight block leading-none">
                MyBAZAARIO Connect
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Internal Team Workspace
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleDark}
            aria-label={darkMode ? 'Switch to light theme' : 'Switch to dark theme'}
            className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            <span>{darkMode ? 'Light mode' : 'Dark mode'}</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
        <section className="lg:col-span-6 order-2 lg:order-1 space-y-5">
          <p className="text-xs font-medium text-emerald-700 dark:text-emerald-400 tracking-wide">
            Authorized Company Workspace · @{bootstrap.allowedDomain} &amp; +91 Team Access
          </p>
          <h1 className="text-3xl lg:text-4xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight [text-wrap:balance]">
            Fast, verified team messaging exclusively for MyBAZAARIO.
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
            Sign in seamlessly using your whitelisted mobile number (+91) or
            company email with instant 6-digit OTP verification across Tech,
            Operations, Merchant Onboarding, and Support.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
            <div className="p-4 rounded-xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <ShieldCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span>Whitelist OTP Gate</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Pre-checked against authorized MyBAZAARIO roster before issuing
                time-limited 6-digit codes.
              </p>
            </div>
            <div className="p-4 rounded-xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <Users className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                <span>Real-Time Channels</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Direct threads, department channels, voice notes, read receipts,
                and persistent sessions.
              </p>
            </div>
          </div>
        </section>

        <section className="lg:col-span-6 order-1 lg:order-2">
          <div className="bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm max-w-md mx-auto w-full">
            {step === 'identifier' && (
              <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('otp');
                    setError(null);
                  }}
                  className={`flex-1 min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    authTab === 'otp'
                      ? 'bg-white dark:bg-[#18242B] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  OTP Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthTab('password');
                    setError(null);
                  }}
                  className={`flex-1 min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    authTab === 'password'
                      ? 'bg-white dark:bg-[#18242B] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Password
                </button>
                {!bootstrap.hasClaimedAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('admin-claim');
                      setError(null);
                    }}
                    className={`flex-1 min-h-[38px] px-2.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                      authTab === 'admin-claim'
                        ? 'bg-white dark:bg-[#18242B] text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    Claim Admin
                  </button>
                )}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="mb-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-800 dark:text-rose-200 leading-relaxed"
              >
                {error}
              </div>
            )}

            {statusNote && (
              <div
                role="status"
                className="mb-4 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{statusNote}</span>
              </div>
            )}

            {/* Password Sign In Form */}
            {step === 'identifier' && authTab === 'password' && (
              <form onSubmit={handlePasswordLogin} className="space-y-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    Company Email &amp; Password
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Sign in with your @{bootstrap.allowedDomain} password (for claimed Admin or password-enrolled accounts).
                  </p>
                </div>
                <div>
                  <label
                    htmlFor="pw-login-email"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Company email
                  </label>
                  <input
                    id="pw-login-email"
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder={`admin@${bootstrap.allowedDomain}`}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label
                    htmlFor="pw-login-pass"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Password
                  </label>
                  <input
                    id="pw-login-pass"
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <Lock className="w-4 h-4" />
                  <span>{loading ? 'Signing in...' : 'Sign In with Password'}</span>
                </button>
              </form>
            )}

            {/* First-Run Admin Claim Form */}
            {step === 'identifier' && authTab === 'admin-claim' && !bootstrap.hasClaimedAdmin && (
              <form onSubmit={handleClaimAdmin} className="space-y-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    Initialize Workspace Admin
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Claim owner access with a @{bootstrap.allowedDomain} email to
                    manage team whitelists and invite codes.
                  </p>
                </div>
                <div>
                  <label
                    htmlFor="admin-claim-name"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Full name
                  </label>
                  <input
                    id="admin-claim-name"
                    type="text"
                    required
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    placeholder="e.g. Aarav Mehta"
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label
                    htmlFor="admin-claim-email"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Company email
                  </label>
                  <input
                    id="admin-claim-email"
                    type="email"
                    required
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder={`admin@${bootstrap.allowedDomain}`}
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label
                    htmlFor="admin-claim-phone"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Mobile number (+91 optional, enables Mobile OTP)
                  </label>
                  <input
                    id="admin-claim-phone"
                    type="tel"
                    value={adminPhone}
                    onChange={(e) => setAdminPhone(e.target.value)}
                    placeholder="+91 9820100099"
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <div>
                  <label
                    htmlFor="admin-claim-dept"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Department
                  </label>
                  <select
                    id="admin-claim-dept"
                    value={adminDept}
                    onChange={(e) => setAdminDept(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  >
                    {DEPARTMENTS.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="admin-claim-pass"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Password
                  </label>
                  <input
                    id="admin-claim-pass"
                    type="password"
                    required
                    minLength={8}
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>{loading ? 'Initializing...' : 'Claim Admin & Enter Workspace'}</span>
                </button>
              </form>
            )}

            {/* Step 1: Enter Mobile Number (+91) or Company Email */}
            {step === 'identifier' && authTab === 'otp' && (
              <form onSubmit={handleRequestOtp} className="space-y-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    Team Member Sign In
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Enter your registered mobile number (+91) or @
                    {bootstrap.allowedDomain} email to receive a 6-digit OTP.
                  </p>
                </div>

                {/* Dual-mode selector */}
                <div
                  role="group"
                  aria-label="Login method"
                  className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80"
                >
                  {(
                    [
                      { id: 'auto', label: 'Auto', icon: Lock },
                      { id: 'phone', label: 'Mobile +91', icon: Smartphone },
                      { id: 'email', label: 'Email', icon: Mail },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = inputMode === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setInputMode(item.id);
                          setError(null);
                        }}
                        className={`min-h-[36px] px-1.5 sm:px-2 py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold flex items-center justify-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-white dark:bg-[#18242B] text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div>
                  <label
                    htmlFor="otp-identifier"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                  >
                    {inputMode === 'email'
                      ? 'Company email address'
                      : inputMode === 'phone'
                        ? 'Mobile number'
                        : 'Mobile number or company email'}
                  </label>
                  <div className="flex items-stretch gap-2">
                    {showCountrySelector && (
                      <select
                        aria-label="Country calling code"
                        value={countryCode}
                        onChange={(e) => setCountryCode(e.target.value)}
                        className="min-h-[44px] px-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs font-mono font-semibold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600 shrink-0"
                      >
                        {COUNTRY_CALLING_CODES.map((cc) => (
                          <option key={cc.code} value={cc.code}>
                            {cc.short}
                          </option>
                        ))}
                      </select>
                    )}

                    <input
                      id="otp-identifier"
                      type={inputMode === 'email' ? 'email' : 'text'}
                      inputMode={inputMode === 'phone' ? 'tel' : 'email'}
                      required
                      value={identifier}
                      onChange={(e) => {
                        setIdentifier(e.target.value);
                        if (error) setError(null);
                      }}
                      placeholder={
                        inputMode === 'email'
                          ? `name@${bootstrap.allowedDomain}`
                          : inputMode === 'phone'
                            ? '98201 00001'
                            : `98201 00001 or name@${bootstrap.allowedDomain}`
                      }
                      className="flex-1 min-w-0 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setShowInviteField((v) => !v)}
                    className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Have a company invite code?</span>
                    {showInviteField ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {showInviteField && (
                    <input
                      type="text"
                      value={inviteCode}
                      onChange={(e) => setInviteCode(e.target.value)}
                      placeholder="e.g. MBZ-A1B2C3"
                      aria-label="Company invite code"
                      className="mt-2 w-full min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading || !identifier.trim()}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{loading ? 'Checking authorization...' : 'Send 6-Digit OTP'}</span>
                </button>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
                  <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    Authorized team roster (quick fill for testing):
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setInputMode('phone');
                        setCountryCode('+91');
                        setIdentifier('9820100001');
                        setError(null);
                      }}
                      className="text-left p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-emerald-500 dark:hover:border-emerald-500 bg-slate-50 dark:bg-[#18242B] transition-colors"
                    >
                      <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Priya Sharma (Ops)
                      </span>
                      <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        +91 9820100001
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInputMode('email');
                        setIdentifier('ananya.singh@mybazaario.com');
                        setError(null);
                      }}
                      className="text-left p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-emerald-500 dark:hover:border-emerald-500 bg-slate-50 dark:bg-[#18242B] transition-colors"
                    >
                      <span className="block text-xs font-semibold text-slate-800 dark:text-slate-100">
                        Ananya Singh (New Hire)
                      </span>
                      <span className="block text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                        ananya.singh@mybazaario.com
                      </span>
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Step 2: 6-Box OTP Verification */}
            {step === 'otp' && sentMeta && (
              <form onSubmit={handleOtpFormSubmit} className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setStep('identifier');
                      setError(null);
                      setStatusNote(null);
                    }}
                    className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>
                      Edit {sentMeta.channel === 'phone' ? 'number' : 'email'}
                    </span>
                  </button>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                    Expires in 5m
                  </span>
                </div>

                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    Enter 6-Digit OTP
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Verification code sent to{' '}
                    <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                      {sentMeta.maskedIdentifier}
                    </span>
                  </p>
                  {sentMeta.devOtpCode ? (
                    <div className="mt-2.5 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 flex items-center justify-between gap-2">
                      <div className="text-[11px] text-amber-900 dark:text-amber-200">
                        <span className="font-semibold">Sandbox OTP</span> (no SMS/Email gateway configured):{' '}
                        <span className="font-mono font-bold tracking-wider text-xs">
                          {sentMeta.devOtpCode}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setOtpDigits(sentMeta.devOtpCode!.split('').slice(0, 6));
                          setError(null);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-semibold shrink-0 transition-colors"
                      >
                        Fill OTP
                      </button>
                    </div>
                  ) : sentMeta.devConsoleLogged ? (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                      Dev mode: OTP logged to server console output.
                    </p>
                  ) : null}
                </div>

                <div
                  className="grid grid-cols-6 gap-2 pt-1"
                  aria-label="6-digit OTP input"
                >
                  {otpDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        otpInputRefs.current[idx] = el;
                      }}
                      data-testid={`otp-box-${idx}`}
                      type="text"
                      inputMode="numeric"
                      autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                      maxLength={1}
                      aria-label={`OTP digit ${idx + 1}`}
                      value={digit}
                      onChange={(e) => handleOtpBoxChange(idx, e.target.value)}
                      onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                      onPaste={handleOtpPaste}
                      className="h-12 w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-center font-mono tabular-nums text-lg font-bold text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                    />
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={loading || otpDigits.some((d) => !d)}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <Lock className="w-4 h-4" />
                  <span>{loading ? 'Verifying OTP...' : 'Verify & Continue'}</span>
                </button>

                <div className="flex items-center justify-between pt-1 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">
                    Didn&apos;t receive the code?
                  </span>
                  {resendSeconds > 0 ? (
                    <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      Resend in 0:{resendSeconds.toString().padStart(2, '0')}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleRequestOtp()}
                      className="font-semibold text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Resend OTP</span>
                    </button>
                  )}
                </div>
              </form>
            )}

            {/* Step 3: First-Time Profile Setup (Onboarding) */}
            {step === 'onboarding' && onboardingSession && (
              <form onSubmit={handleCompleteOnboarding} className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                      Complete Your Profile
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Set your display name, photo, and team role before joining
                      channels.
                    </p>
                  </div>
                  {onCancelOnboarding && (
                    <button
                      type="button"
                      onClick={onCancelOnboarding}
                      className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 underline shrink-0"
                    >
                      Sign out
                    </button>
                  )}
                </div>

                {/* Profile photo preview & upload */}
                <div className="flex items-center gap-4 p-3 rounded-xl bg-slate-50 dark:bg-[#18242B] border border-slate-200 dark:border-slate-700">
                  <Avatar
                    name={displayName || onboardingSession.user.name || 'MB'}
                    avatarUrl={avatarUrl}
                    size="md"
                  />
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200">
                        <Camera className="w-3.5 h-3.5" />
                        <span>
                          {uploadingAvatar ? 'Uploading...' : 'Upload Photo'}
                        </span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            void handleAvatarFileSelect(f);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      {avatarUrl && (
                        <button
                          type="button"
                          onClick={() => setAvatarUrl(null)}
                          className="text-xs text-slate-500 hover:text-rose-600 inline-flex items-center gap-0.5"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Optional PNG, JPG, or WebP avatar
                    </p>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="onboard-display-name"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Display name
                  </label>
                  <input
                    id="onboard-display-name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Ananya Singh"
                    className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="onboard-dept"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Department
                    </label>
                    <select
                      id="onboard-dept"
                      value={onboardDept}
                      onChange={(e) => setOnboardDept(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    >
                      {DEPARTMENTS.map((dept) => (
                        <option key={dept} value={dept}>
                          {dept}
                        </option>
                      ))}
                    </select>
                  </div>

                  {onboardingSession.user.role === 'Admin' ? (
                    <div>
                      <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Role tag
                      </span>
                      <div className="h-[42px] px-3 py-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-sm font-medium text-emerald-800 dark:text-emerald-300 flex items-center">
                        Admin (Owner)
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label
                        htmlFor="onboard-role"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                      >
                        Role tag
                      </label>
                      <select
                        id="onboard-role"
                        value={onboardRole}
                        onChange={(e) => setOnboardRole(e.target.value as UserRole)}
                        className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading || uploadingAvatar || displayName.trim().length < 2}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {loading ? 'Saving profile...' : 'Enter MyBAZAARIO Connect'}
                  </span>
                </button>
              </form>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
