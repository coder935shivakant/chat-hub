import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  Building2,
  Calendar,
  ExternalLink,
  Filter,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  Phone,
  Pin,
  Plus,
  RotateCcw,
  Save,
  Search,
  Star,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  ContactFilterParams,
  ConversationSummary,
  DepartmentName,
  FilterPresetRecord,
  FilteredMessageRecord,
  MemberUser,
  MessageFilterFlag,
  MessageFilterParams,
  MessageFilterType,
  SavedContactCategory,
  SavedContactRecord,
  SavedContactVisibility,
} from '../types/chat';
import { api } from '../services/api';
import { formatDateSeparator, formatFileSize, formatMessageTime } from '../utils/chatLogic';
import { Avatar } from './Avatar';

export type FilterWorkspaceTab = 'messages' | 'contacts' | 'saved';

export interface ContactDraftSeed {
  linkedUserId?: string | null;
  fullName: string;
  phone?: string;
  email?: string;
  companyOrHub?: string;
  department?: string;
  designation?: string;
  category?: SavedContactCategory;
  city?: string;
  notes?: string;
  visibility?: SavedContactVisibility;
}

interface FilterWorkspaceProps {
  token: string;
  currentUser: MemberUser;
  conversations: ConversationSummary[];
  members: MemberUser[];
  initialTab?: FilterWorkspaceTab;
  contactSeed?: ContactDraftSeed | null;
  onClearContactSeed?: () => void;
  onJumpToMessage: (conversationId: string, messageId: string) => void;
  onStartDirectChat: (memberId: string) => void;
  onMessageSavedUpdated?: (messageId: string, isSaved: boolean, tag: string | null, note: string | null) => void;
  onToast: (text: string) => void;
}

const DEPARTMENTS: Array<DepartmentName | string> = [
  'Tech / Development',
  'Operations',
  'Sales & Merchant Ops',
  'Customer Support',
  'Leadership',
];

const CONTACT_CATEGORIES: Array<{ value: SavedContactCategory; label: string }> = [
  { value: 'team', label: 'Team Member' },
  { value: 'merchant', label: 'Merchant Partner' },
  { value: 'vendor', label: 'Vendor / Fleet' },
  { value: 'support', label: 'Support Escalation' },
  { value: 'leadership', label: 'Leadership' },
];

const SAVED_TAGS = ['Important', 'Decision', 'Follow-up', 'Reference', 'Merchant Info'];

const DEFAULT_MSG_FILTERS: MessageFilterParams = {
  q: '',
  conversationId: 'all',
  senderId: 'all',
  department: 'all',
  messageType: 'all',
  flag: 'all',
  savedTag: 'all',
  dateFrom: '',
  dateTo: '',
  sort: 'newest',
  limit: 40,
  offset: 0,
};

const DEFAULT_CONTACT_FILTERS: ContactFilterParams = {
  q: '',
  category: 'all',
  department: 'all',
  favoritesOnly: false,
  visibility: 'all',
  sort: 'favorites_first',
};

export function FilterWorkspace({
  token,
  currentUser,
  conversations,
  members,
  initialTab = 'messages',
  contactSeed = null,
  onClearContactSeed,
  onJumpToMessage,
  onStartDirectChat,
  onMessageSavedUpdated,
  onToast,
}: FilterWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<FilterWorkspaceTab>(initialTab);

  // Message filter state (backed by /api/filter/messages)
  const [msgFilters, setMsgFilters] = useState<MessageFilterParams>(DEFAULT_MSG_FILTERS);
  const [msgResults, setMsgResults] = useState<FilteredMessageRecord[]>([]);
  const [msgTotal, setMsgTotal] = useState(0);
  const [msgHasMore, setMsgHasMore] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);

  // Saved messages tab state (backed by /api/filter/messages?flag=saved)
  const [savedSearch, setSavedSearch] = useState('');
  const [savedTagFilter, setSavedTagFilter] = useState('all');
  const [savedResults, setSavedResults] = useState<FilteredMessageRecord[]>([]);
  const [savedTotal, setSavedTotal] = useState(0);
  const [loadingSaved, setLoadingSaved] = useState(false);

  // Inline bookmark editor modal/panel state
  const [editingBookmarkMsgId, setEditingBookmarkMsgId] = useState<string | null>(null);
  const [bookmarkTag, setBookmarkTag] = useState('Important');
  const [bookmarkNote, setBookmarkNote] = useState('');
  const [savingBookmark, setSavingBookmark] = useState(false);

  // Filter presets state (backed by /api/filter/presets)
  const [presets, setPresets] = useState<FilterPresetRecord[]>([]);
  const [presetName, setPresetName] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);

  // Contacts state (backed by /api/contacts)
  const [contactFilters, setContactFilters] =
    useState<ContactFilterParams>(DEFAULT_CONTACT_FILTERS);
  const [contacts, setContacts] = useState<SavedContactRecord[]>([]);
  const [loadingContacts, setLoadingContacts] = useState(false);

  // Contact form state (Create / Edit)
  const [contactFormOpen, setContactFormOpen] = useState(false);
  const [editingContactId, setEditingContactId] = useState<string | null>(null);
  const [cLinkedUserId, setCLinkedUserId] = useState<string>('');
  const [cFullName, setCFullName] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cEmail, setCEmail] = useState('');
  const [cCompanyOrHub, setCCompanyOrHub] = useState('');
  const [cDepartment, setCDepartment] = useState('Operations');
  const [cDesignation, setCDesignation] = useState('');
  const [cCategory, setCCategory] = useState<SavedContactCategory>('team');
  const [cCity, setCCity] = useState('');
  const [cNotes, setCNotes] = useState('');
  const [cIsFavorite, setCIsFavorite] = useState(false);
  const [cVisibility, setCVisibility] = useState<SavedContactVisibility>('private');
  const [savingContact, setSavingContact] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  useEffect(() => {
    if (!contactSeed) return;
    setActiveTab('contacts');
    setEditingContactId(null);
    setCLinkedUserId(contactSeed.linkedUserId ?? '');
    setCFullName(contactSeed.fullName);
    setCPhone(contactSeed.phone ?? '');
    setCEmail(contactSeed.email ?? '');
    setCCompanyOrHub(contactSeed.companyOrHub ?? 'MyBAZAARIO');
    setCDepartment(contactSeed.department || 'Operations');
    setCDesignation(contactSeed.designation ?? '');
    setCCategory(contactSeed.category ?? 'team');
    setCCity(contactSeed.city ?? '');
    setCNotes(contactSeed.notes ?? '');
    setCIsFavorite(false);
    setCVisibility(contactSeed.visibility ?? 'private');
    setContactError(null);
    setContactFormOpen(true);
    onClearContactSeed?.();
  }, [contactSeed, onClearContactSeed]);

  const loadPresets = useCallback(async () => {
    try {
      const res = await api.getFilterPresets(token);
      setPresets(res.presets);
    } catch {
      // Non-blocking
    }
  }, [token]);

  useEffect(() => {
    void loadPresets();
  }, [loadPresets]);

  const fetchFilteredMessages = useCallback(
    async (filters: MessageFilterParams, append: boolean = false) => {
      setLoadingMessages(true);
      try {
        const res = await api.filterMessages(token, filters);
        setMsgResults((prev) => (append ? [...prev, ...res.messages] : res.messages));
        setMsgTotal(res.totalCount);
        setMsgHasMore(res.hasMore);
      } catch (err) {
        onToast(err instanceof Error ? err.message : 'Unable to filter messages.');
      } finally {
        setLoadingMessages(false);
      }
    },
    [token, onToast],
  );

  useEffect(() => {
    if (activeTab !== 'messages') return;
    const timer = window.setTimeout(() => {
      void fetchFilteredMessages({ ...msgFilters, offset: 0 }, false);
    }, 150);
    return () => window.clearTimeout(timer);
  }, [activeTab, msgFilters, fetchFilteredMessages]);

  const fetchSavedMessages = useCallback(async () => {
    setLoadingSaved(true);
    try {
      const res = await api.filterMessages(token, {
        q: savedSearch.trim() || undefined,
        flag: 'saved',
        savedTag: savedTagFilter,
        sort: 'newest',
        limit: 60,
      });
      setSavedResults(res.messages);
      setSavedTotal(res.totalCount);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load saved messages.');
    } finally {
      setLoadingSaved(false);
    }
  }, [token, savedSearch, savedTagFilter, onToast]);

  useEffect(() => {
    if (activeTab !== 'saved') return;
    const timer = window.setTimeout(() => {
      void fetchSavedMessages();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [activeTab, fetchSavedMessages]);

  const fetchContacts = useCallback(async () => {
    setLoadingContacts(true);
    try {
      const res = await api.getContacts(token, contactFilters);
      setContacts(res.contacts);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to load contacts.');
    } finally {
      setLoadingContacts(false);
    }
  }, [token, contactFilters, onToast]);

  useEffect(() => {
    if (activeTab !== 'contacts') return;
    const timer = window.setTimeout(() => {
      void fetchContacts();
    }, 150);
    return () => window.clearTimeout(timer);
  }, [activeTab, fetchContacts]);

  const handleSavePreset = async (e: FormEvent) => {
    e.preventDefault();
    if (presetName.trim().length < 2) return;
    setSavingPreset(true);
    try {
      const res = await api.createFilterPreset(token, {
        name: presetName.trim(),
        scope: activeTab === 'contacts' ? 'contacts' : 'messages',
        filters:
          activeTab === 'contacts'
            ? (contactFilters as Record<string, unknown>)
            : (msgFilters as Record<string, unknown>),
      });
      setPresets((prev) => [res.preset, ...prev]);
      setPresetName('');
      onToast('Filter preset saved.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save filter preset.');
    } finally {
      setSavingPreset(false);
    }
  };

  const handleApplyPreset = (preset: FilterPresetRecord) => {
    if (preset.scope === 'contacts') {
      setActiveTab('contacts');
      setContactFilters({
        ...DEFAULT_CONTACT_FILTERS,
        ...(preset.filters as Partial<ContactFilterParams>),
      });
    } else {
      setActiveTab('messages');
      setMsgFilters({
        ...DEFAULT_MSG_FILTERS,
        ...(preset.filters as Partial<MessageFilterParams>),
        offset: 0,
      });
    }
  };

  const handleDeletePreset = async (presetId: string) => {
    try {
      await api.deleteFilterPreset(token, presetId);
      setPresets((prev) => prev.filter((p) => p.id !== presetId));
    } catch {
      onToast('Could not remove preset.');
    }
  };

  const openBookmarkEditor = (msg: FilteredMessageRecord) => {
    setEditingBookmarkMsgId(msg.id);
    setBookmarkTag(msg.savedTag || 'Important');
    setBookmarkNote(msg.savedNote || '');
  };

  const handleSaveBookmark = async (messageId: string) => {
    setSavingBookmark(true);
    try {
      const res = await api.saveMessage(token, messageId, {
        tag: bookmarkTag,
        note: bookmarkNote.trim(),
        toggle: false,
      });
      setEditingBookmarkMsgId(null);
      setMsgResults((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                isSavedByMe: true,
                savedTag: res.message.savedTag,
                savedNote: res.message.savedNote,
              }
            : m,
        ),
      );
      setSavedResults((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                isSavedByMe: true,
                savedTag: res.message.savedTag,
                savedNote: res.message.savedNote,
              }
            : m,
        ),
      );
      onMessageSavedUpdated?.(
        messageId,
        true,
        res.message.savedTag ?? bookmarkTag,
        res.message.savedNote ?? bookmarkNote.trim(),
      );
      onToast('Message saved with details.');
      if (activeTab === 'saved') {
        void fetchSavedMessages();
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to save message.');
    } finally {
      setSavingBookmark(false);
    }
  };

  const handleRemoveSavedMessage = async (messageId: string) => {
    try {
      await api.unsaveMessage(token, messageId);
      setEditingBookmarkMsgId(null);
      setMsgResults((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? { ...m, isSavedByMe: false, savedTag: null, savedNote: null }
            : m,
        ),
      );
      setSavedResults((prev) => prev.filter((m) => m.id !== messageId));
      setSavedTotal((prev) => Math.max(0, prev - 1));
      onMessageSavedUpdated?.(messageId, false, null, null);
      onToast('Removed from saved messages.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to unsave message.');
    }
  };

  const resetContactForm = () => {
    setEditingContactId(null);
    setCLinkedUserId('');
    setCFullName('');
    setCPhone('');
    setCEmail('');
    setCCompanyOrHub('');
    setCDepartment('Operations');
    setCDesignation('');
    setCCategory('team');
    setCCity('');
    setCNotes('');
    setCIsFavorite(false);
    setCVisibility('private');
    setContactError(null);
  };

  const openEditContact = (c: SavedContactRecord) => {
    setEditingContactId(c.id);
    setCLinkedUserId(c.linkedUserId ?? '');
    setCFullName(c.fullName);
    setCPhone(c.phone);
    setCEmail(c.email);
    setCCompanyOrHub(c.companyOrHub);
    setCDepartment(c.department || 'Operations');
    setCDesignation(c.designation);
    setCCategory(c.category);
    setCCity(c.city);
    setCNotes(c.notes);
    setCIsFavorite(c.isFavorite);
    setCVisibility(c.visibility);
    setContactError(null);
    setContactFormOpen(true);
  };

  const handleSubmitContact = async (e: FormEvent) => {
    e.preventDefault();
    setContactError(null);
    setSavingContact(true);
    try {
      if (editingContactId) {
        await api.updateContact(token, editingContactId, {
          fullName: cFullName.trim(),
          phone: cPhone.trim(),
          email: cEmail.trim(),
          companyOrHub: cCompanyOrHub.trim(),
          department: cDepartment,
          designation: cDesignation.trim(),
          category: cCategory,
          city: cCity.trim(),
          notes: cNotes.trim(),
          isFavorite: cIsFavorite,
          visibility: cVisibility,
        });
        onToast('Contact details updated.');
      } else {
        await api.createContact(token, {
          linkedUserId: cLinkedUserId || null,
          fullName: cFullName.trim(),
          phone: cPhone.trim(),
          email: cEmail.trim(),
          companyOrHub: cCompanyOrHub.trim(),
          department: cDepartment,
          designation: cDesignation.trim(),
          category: cCategory,
          city: cCity.trim(),
          notes: cNotes.trim(),
          isFavorite: cIsFavorite,
          visibility: cVisibility,
        });
        onToast('Contact saved.');
      }
      resetContactForm();
      setContactFormOpen(false);
      await fetchContacts();
    } catch (err) {
      setContactError(err instanceof Error ? err.message : 'Unable to save contact.');
    } finally {
      setSavingContact(false);
    }
  };

  const handleToggleFavoriteContact = async (c: SavedContactRecord) => {
    try {
      const res = await api.updateContact(token, c.id, { isFavorite: !c.isFavorite });
      setContacts((prev) =>
        prev.map((item) => (item.id === c.id ? res.contact : item)),
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update favorite status.');
    }
  };

  const handleDeleteContact = async (c: SavedContactRecord) => {
    try {
      await api.deleteContact(token, c.id);
      setContacts((prev) => prev.filter((item) => item.id !== c.id));
      onToast('Saved contact deleted.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not delete contact.');
    }
  };

  const activeMessageFilterCount = [
    msgFilters.q?.trim(),
    msgFilters.conversationId !== 'all' ? msgFilters.conversationId : '',
    msgFilters.senderId !== 'all' ? msgFilters.senderId : '',
    msgFilters.department !== 'all' ? msgFilters.department : '',
    msgFilters.messageType !== 'all' ? msgFilters.messageType : '',
    msgFilters.flag !== 'all' ? msgFilters.flag : '',
    msgFilters.dateFrom,
    msgFilters.dateTo,
  ].filter(Boolean).length;

  const activeMembers = members.filter((m) => m.accountStatus === 'active');

  return (
    <div className="flex-1 h-full overflow-y-auto chat-scroll bg-slate-50 dark:bg-[#0B1215] p-4 sm:p-6">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Workspace Header */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
              <Filter className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
              <span>Filter Explorer &amp; Saved Records</span>
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Server-backed filtering across messages, team/merchant contacts, and bookmarked records.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Filter and saved section tabs"
            className="flex items-center gap-1 bg-slate-200/70 dark:bg-[#18242B] p-1 rounded-xl self-start lg:self-auto"
          >
            {(
              [
                { id: 'messages', label: 'Messages Filter' },
                { id: 'contacts', label: 'Saved Contacts' },
                { id: 'saved', label: 'Saved Messages' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                onClick={() => setActiveTab(t.id)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === t.id
                    ? 'bg-white dark:bg-[#111B21] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* TAB 1: MESSAGES FILTER */}
        {activeTab === 'messages' && (
          <div className="space-y-4">
            <section className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex flex-col md:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    aria-label="Filter messages by text, sender, URL, or filename"
                    value={msgFilters.q ?? ''}
                    onChange={(e) =>
                      setMsgFilters((prev) => ({ ...prev, q: e.target.value, offset: 0 }))
                    }
                    placeholder="Filter by keyword, link, attachment filename, or sender..."
                    className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setMsgFilters(DEFAULT_MSG_FILTERS)}
                  disabled={activeMessageFilterCount === 0}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset ({activeMessageFilterCount})</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label
                    htmlFor="flt-channel"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Channel / Thread
                  </label>
                  <select
                    id="flt-channel"
                    value={msgFilters.conversationId ?? 'all'}
                    onChange={(e) =>
                      setMsgFilters((prev) => ({
                        ...prev,
                        conversationId: e.target.value,
                        offset: 0,
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="all">All conversations</option>
                    {conversations.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.type === 'direct' ? c.name : `#${c.name}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="flt-sender"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Sender
                  </label>
                  <select
                    id="flt-sender"
                    value={msgFilters.senderId ?? 'all'}
                    onChange={(e) =>
                      setMsgFilters((prev) => ({
                        ...prev,
                        senderId: e.target.value,
                        offset: 0,
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="all">All team members</option>
                    {activeMembers.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.role})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="flt-dept"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Department
                  </label>
                  <select
                    id="flt-dept"
                    value={msgFilters.department ?? 'all'}
                    onChange={(e) =>
                      setMsgFilters((prev) => ({
                        ...prev,
                        department: e.target.value,
                        offset: 0,
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="all">All departments</option>
                    {DEPARTMENTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="flt-type"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Message Type
                  </label>
                  <select
                    id="flt-type"
                    value={msgFilters.messageType ?? 'all'}
                    onChange={(e) =>
                      setMsgFilters((prev) => ({
                        ...prev,
                        messageType: e.target.value as MessageFilterType,
                        offset: 0,
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="all">All formats</option>
                    <option value="text">Text only</option>
                    <option value="image">Images</option>
                    <option value="file">Documents &amp; Files</option>
                    <option value="voice">Voice Notes</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="flt-flag"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Status / Category Flag
                  </label>
                  <select
                    id="flt-flag"
                    value={msgFilters.flag ?? 'all'}
                    onChange={(e) =>
                      setMsgFilters((prev) => ({
                        ...prev,
                        flag: e.target.value as MessageFilterFlag,
                        offset: 0,
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="all">Any status</option>
                    <option value="saved">Saved / Bookmarked</option>
                    <option value="pinned">Pinned announcements</option>
                    <option value="action_open">Open Action Items</option>
                    <option value="action_done">Completed Action Items</option>
                    <option value="has_links">Contains Links</option>
                    <option value="has_attachments">Has Attachments</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="flt-date-from"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    From Date
                  </label>
                  <input
                    id="flt-date-from"
                    type="date"
                    value={msgFilters.dateFrom ?? ''}
                    onChange={(e) =>
                      setMsgFilters((prev) => ({ ...prev, dateFrom: e.target.value, offset: 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs font-mono text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="flt-date-to"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    To Date
                  </label>
                  <input
                    id="flt-date-to"
                    type="date"
                    value={msgFilters.dateTo ?? ''}
                    onChange={(e) =>
                      setMsgFilters((prev) => ({ ...prev, dateTo: e.target.value, offset: 0 }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs font-mono text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="flt-sort"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Sort Order
                  </label>
                  <select
                    id="flt-sort"
                    value={msgFilters.sort ?? 'newest'}
                    onChange={(e) =>
                      setMsgFilters((prev) => ({
                        ...prev,
                        sort: e.target.value === 'oldest' ? 'oldest' : 'newest',
                        offset: 0,
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="newest">Newest first</option>
                    <option value="oldest">Oldest first</option>
                  </select>
                </div>
              </div>

              {/* Save & Recall Filter Presets */}
              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Saved presets:
                  </span>
                  {presets.filter((p) => p.scope === 'messages').length === 0 ? (
                    <span className="text-xs text-slate-400">
                      None saved yet
                    </span>
                  ) : (
                    presets
                      .filter((p) => p.scope === 'messages')
                      .map((preset) => (
                        <div
                          key={preset.id}
                          className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B]"
                        >
                          <button
                            type="button"
                            onClick={() => handleApplyPreset(preset)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 whitespace-nowrap"
                          >
                            {preset.name}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeletePreset(preset.id)}
                            aria-label={`Delete preset ${preset.name}`}
                            className="pr-2 pl-1 py-1 text-slate-400 hover:text-rose-600"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ))
                  )}
                </div>

                <form onSubmit={handleSavePreset} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    placeholder="Preset name (e.g. Ops Pinned)"
                    aria-label="Filter preset name"
                    className="min-h-[36px] px-3 py-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  <button
                    type="submit"
                    disabled={savingPreset || presetName.trim().length < 2}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-emerald-700 hover:bg-slate-800 dark:hover:bg-emerald-800 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Save Filter</span>
                  </button>
                </form>
              </div>
            </section>

            {/* Results Counter */}
            <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 px-1">
              <span className="font-mono tabular-nums">
                {loadingMessages
                  ? 'Querying database...'
                  : `${msgTotal} matching message${msgTotal === 1 ? '' : 's'}`}
              </span>
            </div>

            {/* Filtered Messages List */}
            {!loadingMessages && msgResults.length === 0 ? (
              <div className="p-10 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  No messages match these filters
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Adjust the channel, sender, date range, or keyword filter to broaden results.
                </p>
              </div>
            ) : (
              <ul className="space-y-3">
                {msgResults.map((item) => (
                  <li
                    key={item.id}
                    className="p-4 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 space-y-2.5"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          {item.conversationName}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {item.senderName}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.senderDepartment}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDateSeparator(item.createdAt)} {formatMessageTime(item.createdAt)}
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
                        {item.isSavedByMe && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                              <BookmarkCheck className="w-3 h-3" />
                              <span>Saved ({item.savedTag || 'Important'})</span>
                            </span>
                          </>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openBookmarkEditor(item)}
                          className={`min-h-[34px] px-2.5 py-1 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                            item.isSavedByMe
                              ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200'
                              : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {item.isSavedByMe ? (
                            <BookmarkCheck className="w-3.5 h-3.5" />
                          ) : (
                            <Bookmark className="w-3.5 h-3.5" />
                          )}
                          <span>{item.isSavedByMe ? 'Edit Save' : 'Save Message'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => onJumpToMessage(item.conversationId, item.id)}
                          className="min-h-[34px] px-3 py-1 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap"
                        >
                          Open in chat
                        </button>
                      </div>
                    </div>

                    {item.body && (
                      <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap break-words">
                        {item.body}
                      </p>
                    )}

                    {item.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 text-xs text-slate-600 dark:text-slate-300">
                        {item.attachments.map((a) => (
                          <span key={a.id} className="font-mono tabular-nums">
                            Attachment: {a.originalName} ({formatFileSize(a.sizeBytes)})
                          </span>
                        ))}
                      </div>
                    )}

                    {item.linkPreviews.length > 0 && (
                      <div className="flex flex-wrap gap-3 text-xs">
                        {item.linkPreviews.map((lp) => (
                          <a
                            key={lp.url}
                            href={lp.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 hover:underline"
                          >
                            <ExternalLink className="w-3 h-3" />
                            <span>{lp.title}</span>
                          </a>
                        ))}
                      </div>
                    )}

                    {item.savedNote && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 pt-1 border-t border-slate-100 dark:border-slate-800">
                        Saved note: {item.savedNote}
                      </p>
                    )}

                    {editingBookmarkMsgId === item.id && (
                      <div className="pt-3 mt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5">
                        <div className="sm:w-44">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                            Label
                          </label>
                          <select
                            value={bookmarkTag}
                            onChange={(e) => setBookmarkTag(e.target.value)}
                            aria-label="Saved message tag"
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                          >
                            {SAVED_TAGS.map((tag) => (
                              <option key={tag} value={tag}>
                                {tag}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex-1">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                            Personal note (optional)
                          </label>
                          <input
                            type="text"
                            value={bookmarkNote}
                            onChange={(e) => setBookmarkNote(e.target.value)}
                            placeholder="Add context or follow-up reminder..."
                            className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={savingBookmark}
                            onClick={() => void handleSaveBookmark(item.id)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                          >
                            {savingBookmark ? 'Saving...' : 'Save'}
                          </button>
                          {item.isSavedByMe && (
                            <button
                              type="button"
                              onClick={() => void handleRemoveSavedMessage(item.id)}
                              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-medium hover:bg-rose-50 dark:hover:bg-rose-950/40"
                            >
                              Remove
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setEditingBookmarkMsgId(null)}
                            className="min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {msgHasMore && (
              <div className="flex justify-center pt-2">
                <button
                  type="button"
                  disabled={loadingMessages}
                  onClick={() => {
                    const next = {
                      ...msgFilters,
                      offset: msgResults.length,
                    };
                    setMsgFilters(next);
                    void fetchFilteredMessages(next, true);
                  }}
                  className="min-h-[40px] px-5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#111B21] text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Load more results
                </button>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: SAVED CONTACTS & DETAILS */}
        {activeTab === 'contacts' && (
          <div className="space-y-4">
            <section className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    aria-label="Filter saved contacts"
                    value={contactFilters.q ?? ''}
                    onChange={(e) =>
                      setContactFilters((prev) => ({ ...prev, q: e.target.value }))
                    }
                    placeholder="Filter contacts by name, +91 phone, email, hub, city, or notes..."
                    className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setContactFilters((prev) => ({
                        ...prev,
                        favoritesOnly: !prev.favoritesOnly,
                      }))
                    }
                    className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      contactFilters.favoritesOnly
                        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200'
                        : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Star className="w-3.5 h-3.5" />
                    <span>Favorites</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      resetContactForm();
                      setContactFormOpen((v) => !v);
                    }}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    <span>{contactFormOpen ? 'Close Form' : 'Save New Contact'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label
                    htmlFor="cnt-cat"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Category
                  </label>
                  <select
                    id="cnt-cat"
                    value={contactFilters.category ?? 'all'}
                    onChange={(e) =>
                      setContactFilters((prev) => ({
                        ...prev,
                        category: e.target.value as ContactFilterParams['category'],
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="all">All categories</option>
                    {CONTACT_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="cnt-dept"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Department
                  </label>
                  <select
                    id="cnt-dept"
                    value={contactFilters.department ?? 'all'}
                    onChange={(e) =>
                      setContactFilters((prev) => ({
                        ...prev,
                        department: e.target.value,
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="all">All departments</option>
                    {DEPARTMENTS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="cnt-vis"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Visibility
                  </label>
                  <select
                    id="cnt-vis"
                    value={contactFilters.visibility ?? 'all'}
                    onChange={(e) =>
                      setContactFilters((prev) => ({
                        ...prev,
                        visibility: e.target.value as ContactFilterParams['visibility'],
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="all">All visible contacts</option>
                    <option value="team">Shared with Team</option>
                    <option value="private">Private (My contacts)</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="cnt-sort"
                    className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Sort Order
                  </label>
                  <select
                    id="cnt-sort"
                    value={contactFilters.sort ?? 'favorites_first'}
                    onChange={(e) =>
                      setContactFilters((prev) => ({
                        ...prev,
                        sort: e.target.value as ContactFilterParams['sort'],
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                  >
                    <option value="favorites_first">Favorites first</option>
                    <option value="name_asc">Name (A–Z)</option>
                    <option value="recent">Recently updated</option>
                  </select>
                </div>
              </div>
            </section>

            {/* Add / Edit Contact Form (Single-elevation sibling section) */}
            {contactFormOpen && (
              <form
                onSubmit={handleSubmitContact}
                className="p-5 rounded-2xl bg-white dark:bg-[#111B21] border border-emerald-300 dark:border-emerald-800 space-y-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <UserPlus className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      {editingContactId ? 'Edit Saved Contact' : 'Save Contact & Details'}
                    </h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      resetContactForm();
                      setContactFormOpen(false);
                    }}
                    className="text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  >
                    Cancel
                  </button>
                </div>

                {contactError && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200"
                  >
                    {contactError}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div>
                    <label
                      htmlFor="sc-name"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Full name *
                    </label>
                    <input
                      id="sc-name"
                      type="text"
                      required
                      minLength={2}
                      value={cFullName}
                      onChange={(e) => setCFullName(e.target.value)}
                      placeholder="e.g. Suresh Gupta"
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="sc-phone"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Phone number (+91 default)
                    </label>
                    <input
                      id="sc-phone"
                      type="tel"
                      value={cPhone}
                      onChange={(e) => setCPhone(e.target.value)}
                      placeholder="+91 98201 00099"
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm font-mono text-slate-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="sc-email"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Email address
                    </label>
                    <input
                      id="sc-email"
                      type="email"
                      value={cEmail}
                      onChange={(e) => setCEmail(e.target.value)}
                      placeholder="name@company.com"
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="sc-hub"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Company / Hub / Store
                    </label>
                    <input
                      id="sc-hub"
                      type="text"
                      value={cCompanyOrHub}
                      onChange={(e) => setCCompanyOrHub(e.target.value)}
                      placeholder="e.g. Koramangala Hub"
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="sc-designation"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Role / Designation
                    </label>
                    <input
                      id="sc-designation"
                      type="text"
                      value={cDesignation}
                      onChange={(e) => setCDesignation(e.target.value)}
                      placeholder="e.g. Hub Supervisor"
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="sc-city"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      City / Zone
                    </label>
                    <input
                      id="sc-city"
                      type="text"
                      value={cCity}
                      onChange={(e) => setCCity(e.target.value)}
                      placeholder="e.g. Bengaluru"
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="sc-category"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Contact category
                    </label>
                    <select
                      id="sc-category"
                      value={cCategory}
                      onChange={(e) => setCCategory(e.target.value as SavedContactCategory)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white"
                    >
                      {CONTACT_CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="sc-dept"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Department
                    </label>
                    <select
                      id="sc-dept"
                      value={cDepartment}
                      onChange={(e) => setCDepartment(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white"
                    >
                      {DEPARTMENTS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="sc-visibility"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Visibility
                    </label>
                    <select
                      id="sc-visibility"
                      value={cVisibility}
                      onChange={(e) =>
                        setCVisibility(e.target.value as SavedContactVisibility)
                      }
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white"
                    >
                      <option value="private">Private (only visible to me)</option>
                      <option value="team">Team shared (all members)</option>
                    </select>
                  </div>
                </div>

                {!editingContactId && (
                  <div>
                    <label
                      htmlFor="sc-linked"
                      className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                    >
                      Link to MyBAZAARIO teammate (optional, enables direct chat)
                    </label>
                    <select
                      id="sc-linked"
                      value={cLinkedUserId}
                      onChange={(e) => {
                        const uid = e.target.value;
                        setCLinkedUserId(uid);
                        const member = activeMembers.find((m) => m.id === uid);
                        if (member && !cFullName.trim()) {
                          setCFullName(member.name);
                          setCEmail(member.email);
                          setCPhone(member.phone ?? '');
                          setCDepartment(member.department);
                          setCDesignation(member.role);
                        }
                      }}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white"
                    >
                      <option value="">External / Unlinked contact</option>
                      {activeMembers.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.department})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="sc-notes"
                    className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    Notes &amp; details
                  </label>
                  <textarea
                    id="sc-notes"
                    rows={2}
                    value={cNotes}
                    onChange={(e) => setCNotes(e.target.value)}
                    placeholder="Delivery hours, KYC status, escalation preferences, alternate numbers..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white"
                  />
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cIsFavorite}
                      onChange={(e) => setCIsFavorite(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                    />
                    <span>Mark as favorite contact</span>
                  </label>

                  <button
                    type="submit"
                    disabled={savingContact || cFullName.trim().length < 2}
                    className="min-h-[42px] px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-semibold transition-colors"
                  >
                    {savingContact
                      ? 'Saving...'
                      : editingContactId
                        ? 'Update Contact'
                        : 'Save Contact'}
                  </button>
                </div>
              </form>
            )}

            {/* Contacts Count & Grid */}
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums px-1">
              {loadingContacts
                ? 'Loading contacts...'
                : `${contacts.length} saved contact${contacts.length === 1 ? '' : 's'}`}
            </div>

            {!loadingContacts && contacts.length === 0 ? (
              <div className="p-10 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  No contacts match this filter
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Save team, merchant, vendor, or hub contacts to keep verified numbers and notes handy.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {contacts.map((c) => {
                  const canManage =
                    c.ownerId === currentUser.id ||
                    (currentUser.role === 'Admin' && c.visibility === 'team');
                  return (
                    <div
                      key={c.id}
                      className="p-4 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar
                            name={c.fullName}
                            avatarUrl={c.linkedUserAvatarUrl}
                            presence={c.linkedUserPresence ?? undefined}
                            size="md"
                          />
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                              {c.fullName}
                            </p>
                            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {[c.designation, c.department, c.category]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {canManage && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleToggleFavoriteContact(c)}
                                aria-label={
                                  c.isFavorite
                                    ? `Remove ${c.fullName} from favorites`
                                    : `Favorite ${c.fullName}`
                                }
                                title={c.isFavorite ? 'Favorited' : 'Favorite'}
                                className={`p-2 rounded-lg transition-colors ${
                                  c.isFavorite
                                    ? 'text-amber-500 bg-amber-50 dark:bg-amber-950/40'
                                    : 'text-slate-400 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                <Star
                                  className={`w-4 h-4 ${c.isFavorite ? 'fill-current' : ''}`}
                                />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditContact(c)}
                                aria-label={`Edit ${c.fullName}`}
                                title="Edit contact"
                                className="p-2 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteContact(c)}
                                aria-label={`Delete ${c.fullName}`}
                                title="Delete contact"
                                className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                        {c.phone && (
                          <div className="flex items-center gap-1.5 font-mono tabular-nums truncate">
                            <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>{c.phone}</span>
                          </div>
                        )}
                        {c.email && (
                          <div className="flex items-center gap-1.5 truncate">
                            <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{c.email}</span>
                          </div>
                        )}
                        {c.companyOrHub && (
                          <div className="flex items-center gap-1.5 truncate">
                            <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{c.companyOrHub}</span>
                          </div>
                        )}
                        {c.city && (
                          <div className="flex items-center gap-1.5 truncate">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span className="truncate">{c.city}</span>
                          </div>
                        )}
                      </div>

                      {c.notes && (
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed pt-2 border-t border-slate-100 dark:border-slate-800">
                          {c.notes}
                        </p>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <span>
                          {c.visibility === 'team' ? 'Shared with team' : 'Private'}
                          {c.ownerName ? ` · Saved by ${c.ownerName}` : ''}
                        </span>
                        {c.linkedUserId && c.linkedUserId !== currentUser.id && (
                          <button
                            type="button"
                            onClick={() => onStartDirectChat(c.linkedUserId!)}
                            className="px-3 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 font-semibold flex items-center gap-1"
                          >
                            <MessageSquare className="w-3 h-3" />
                            <span>Message</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: SAVED MESSAGES & NOTES */}
        {activeTab === 'saved' && (
          <div className="space-y-4">
            <section className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  aria-label="Search saved messages"
                  value={savedSearch}
                  onChange={(e) => setSavedSearch(e.target.value)}
                  placeholder="Search bookmarked messages..."
                  className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>

              <select
                aria-label="Filter saved messages by label"
                value={savedTagFilter}
                onChange={(e) => setSavedTagFilter(e.target.value)}
                className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs font-medium text-slate-900 dark:text-white"
              >
                <option value="all">All labels</option>
                {SAVED_TAGS.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </section>

            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums px-1">
              {loadingSaved
                ? 'Loading saved messages...'
                : `${savedTotal} saved message${savedTotal === 1 ? '' : 's'}`}
            </div>

            {!loadingSaved && savedResults.length === 0 ? (
              <div className="p-10 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 text-center space-y-2">
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                  No saved messages yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Click the Bookmark icon on any message inside a chat thread or filter results to save important decisions and notes.
                </p>
              </div>
            ) : (
              <ul className="space-y-3">
                {savedResults.map((item) => (
                  <li
                    key={item.id}
                    className="p-4 rounded-2xl bg-white dark:bg-[#111B21] border border-slate-200 dark:border-slate-800 space-y-2.5"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                          {item.savedTag || 'Important'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{item.conversationName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {item.senderName}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3" />
                          <span>
                            {formatDateSeparator(item.createdAt)} {formatMessageTime(item.createdAt)}
                          </span>
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openBookmarkEditor(item)}
                          className="min-h-[34px] px-2.5 py-1 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200"
                        >
                          Edit Note
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveSavedMessage(item.id)}
                          className="min-h-[34px] px-2.5 py-1 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-medium text-rose-600 dark:text-rose-300"
                        >
                          Unsave
                        </button>
                        <button
                          type="button"
                          onClick={() => onJumpToMessage(item.conversationId, item.id)}
                          className="min-h-[34px] px-3 py-1 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                        >
                          Open in chat
                        </button>
                      </div>
                    </div>

                    {item.body && (
                      <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap break-words">
                        {item.body}
                      </p>
                    )}

                    {item.savedNote && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 pt-1 border-t border-slate-100 dark:border-slate-800">
                        Note: {item.savedNote}
                      </p>
                    )}

                    {editingBookmarkMsgId === item.id && (
                      <div className="pt-3 mt-2 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5">
                        <div className="sm:w-44">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                            Label
                          </label>
                          <select
                            value={bookmarkTag}
                            onChange={(e) => setBookmarkTag(e.target.value)}
                            className="w-full min-h-[38px] px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                          >
                            {SAVED_TAGS.map((tag) => (
                              <option key={tag} value={tag}>
                                {tag}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex-1">
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                            Note
                          </label>
                          <input
                            type="text"
                            value={bookmarkNote}
                            onChange={(e) => setBookmarkNote(e.target.value)}
                            placeholder="Add note..."
                            className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#18242B] text-xs text-slate-900 dark:text-white"
                          />
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={savingBookmark}
                            onClick={() => void handleSaveBookmark(item.id)}
                            className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingBookmarkMsgId(null)}
                            className="min-h-[38px] px-2.5 py-1.5 rounded-xl text-xs text-slate-500"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
