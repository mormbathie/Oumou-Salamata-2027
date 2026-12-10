import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowLeft, Check, CheckCheck, LifeBuoy, LogOut, Maximize2, MessageSquarePlus, MessagesSquare, Search, Send, Trash2, UserPlus, Users, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { chatApi, type ChatConversation, type ChatMessage, type Contact } from '../services/api';
import { useLive } from '../live/LiveContext';
import { registerBackCloser } from '../live/backButton';
import { useAuth } from '../auth/AuthContext';
import { locale, t, translateMessage } from '../i18n/index';

const errorText = (error: any, fallback: string) => error?.response?.data?.message ? translateMessage(error.response.data.message) : t(fallback);
const time = (value: string) => new Date(value).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
const day = (value: string) => { const date = new Date(value); const today = new Date(); const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
  return date.toDateString() === today.toDateString() ? t('Aujourd’hui') : date.toDateString() === yesterday.toDateString() ? t('Hier') : date.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' }); };
const shortDate = (value: string) => { const date = new Date(value); return date.toDateString() === new Date().toDateString() ? time(value) : date.toLocaleDateString(locale(), { day: 'numeric', month: 'short' }); };
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]?.toUpperCase()).join('') || '?';
// Titles written by the server for the support and unnamed conversations, in the reader's language.
const shownTitle = (title: string) => title === 'Support de l’application' ? t(title) : title.startsWith('Support · ') ? `${t('Support')} · ${title.slice(10)}` : ['Groupe', 'Conversation'].includes(title) ? t(title) : title;
const LIST_EVERY_MS = 6000;
const THREAD_EVERY_MS = 3000;

// Profile photos already loaded in this session, by account and photo version.
const photoCache = new Map<string, Promise<string>>();
const photoUrl = (userId: string, version: string) => {
  const key = `${userId}:${version}`;
  if (!photoCache.has(key)) photoCache.set(key, chatApi.photo(userId).then(blob => URL.createObjectURL(blob)).catch(() => { photoCache.delete(key); return ''; }));
  return photoCache.get(key)!;
};

/** A person's profile photo, or the initials of the name when there is none. */
export function PersonPhoto({ userId, photo, name, className = 'h-9 w-9 text-xs' }: { userId: string; photo: string | null | undefined; name: string; className?: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => { let active = true; if (photo) void photoUrl(userId, photo).then(value => { if (active) setUrl(value); }); else setUrl(''); return () => { active = false; }; }, [userId, photo]);
  return url ? <img src={url} alt="" aria-hidden="true" className={`shrink-0 rounded-full object-cover ${className}`} />
    : <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-full bg-emerald-100 font-bold text-emerald-800 ${className}`}>{initials(name)}</span>;
}

function Avatar({ conversation, myId }: { conversation: Pick<ChatConversation, 'kind' | 'title' | 'members'>; myId: string }) {
  const other = conversation.kind === 'DIRECT' ? conversation.members.find(member => member.userId !== myId) : null;
  if (other) return <PersonPhoto userId={other.userId} photo={other.photo} name={other.name} className="h-10 w-10 text-sm" />;
  const tone = conversation.kind === 'SUPPORT' ? 'bg-rose-100 text-rose-700' : conversation.kind === 'GROUP' ? 'bg-emerald-100 text-emerald-800' : 'bg-emerald-100 text-emerald-800';
  return <span aria-hidden="true" className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-bold ${tone}`}>
    {conversation.kind === 'SUPPORT' ? <LifeBuoy className="h-5 w-5" /> : conversation.kind === 'GROUP' ? <Users className="h-5 w-5" /> : initials(conversation.title)}
  </span>;
}

/** Choosing people: a search field and the list of the accounts this person can reach. */
function PeoplePicker({ contacts, selected, onToggle, multiple }: { contacts: Contact[] | null; selected: string[]; onToggle: (id: string) => void; multiple: boolean }) {
  const [query, setQuery] = useState('');
  const shown = (contacts || []).filter(contact => `${contact.name} ${contact.label}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="space-y-2">
    <label className="relative block"><Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><span className="sr-only">{t('Rechercher une personne')}</span>
      <input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder={t('Rechercher un nom ou un rôle…')} className="w-full rounded-lg border border-slate-300 py-2.5 ps-9 pe-3 text-base sm:text-sm" /></label>
    <ul className="max-h-72 space-y-1 overflow-y-auto">
      {contacts === null ? <li className="p-3 text-sm text-slate-500">{t('Chargement…')}</li>
        : !shown.length ? <li className="p-3 text-sm text-slate-500">{t('Personne ne correspond.')}</li>
        : shown.map(contact => { const on = selected.includes(contact.id); return <li key={contact.id}>
          <button type="button" onClick={() => onToggle(contact.id)} aria-pressed={multiple ? on : undefined} className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-start hover:bg-emerald-50 ${on ? 'bg-emerald-50 ring-1 ring-emerald-300' : ''}`}>
            <PersonPhoto userId={contact.id} photo={contact.photo} name={contact.name} />
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold text-slate-900">{contact.name}</span><span className="block truncate text-xs capitalize text-slate-500">{contact.label}</span></span>
            {multiple && <span aria-hidden="true" className={`flex h-5 w-5 items-center justify-center rounded border ${on ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-300'}`}>{on && <Check className="h-3.5 w-3.5" />}</span>}
          </button></li>; })}
    </ul>
  </div>;
}

/**
 * Messaging: one-to-one, groups and the support (the administrators answer). New messages arrive every
 * few seconds; a phone notification is sent when the application is closed.
 */
export function MessagesPage() {
  return <ChatPanel />;
}

/**
 * The messaging itself: the full page (`/messages`), or the small window opened from the chat bubble at the
 * bottom right of every page (`widget`), to write without leaving the page.
 */
export function ChatPanel({ widget = false, onClose }: { widget?: boolean; onClose?: () => void }) {
  const { setMessages: setUnreadConversations } = useLive();
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [widgetId, setWidgetId] = useState('');
  const activeId = widget ? widgetId : params.get('c') || '';
  const [conversations, setConversations] = useState<ChatConversation[] | null>(null);
  const [supportAgent, setSupportAgent] = useState(false);
  const [filter, setFilter] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [more, setMore] = useState(false);
  const [threadLoading, setThreadLoading] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [panel, setPanel] = useState<'' | 'direct' | 'group' | 'add' | 'members'>('');
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [groupTitle, setGroupTitle] = useState('');
  const [wide, setWide] = useState(() => !window.matchMedia('(max-width: 1023px)').matches);
  // The small window shows one pane at a time, like a phone.
  const narrow = widget || !wide;
  const bottom = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  // Exactly the height of the page area (between the header and the phone tab bar): only the messages scroll.
  useLayoutEffect(() => {
    const main = widget ? null : box.current?.closest('main');
    if (!main) return;
    const measure = () => setHeight(main.clientHeight);
    measure();
    const observer = new ResizeObserver(measure); observer.observe(main);
    return () => observer.disconnect();
  }, [widget]);
  const lastAt = useRef('');

  useEffect(() => { const query = window.matchMedia('(max-width: 1023px)'); const change = () => setWide(!query.matches); query.addEventListener('change', change); return () => query.removeEventListener('change', change); }, []);
  const open = useCallback((id: string) => { if (widget) setWidgetId(id); else setParams(id ? { c: id } : {}, { replace: !id }); setPanel(''); setError(''); }, [setParams, widget]);
  // On a phone, "back" returns from a conversation to the list.
  useEffect(() => (activeId && narrow ? registerBackCloser(widget ? 'chat-widget-thread' : 'chat-thread', () => open('')) : undefined), [activeId, narrow, open, widget]);

  const loadList = useCallback(async () => {
    try {
      const data = await chatApi.list();
      setConversations(data.items); setSupportAgent(data.supportAgent);
      setUnreadConversations(data.items.filter(item => (item.unread || 0) > 0 && item.id !== activeId).length);
    } catch (e) { setConversations(current => current || []); setError(errorText(e, 'Chargement des conversations impossible.')); }
  }, [activeId, setUnreadConversations]);
  useEffect(() => { void loadList(); const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void loadList(); }, LIST_EVERY_MS); return () => window.clearInterval(timer); }, [loadList]);

  // The open conversation: its latest messages, then the new ones every few seconds.
  useEffect(() => {
    if (!activeId) { setMessages([]); return; }
    let stopped = false;
    setThreadLoading(true); setMessages([]); setMore(false); lastAt.current = '';
    chatApi.messages(activeId).then(data => {
      if (stopped) return;
      setMessages(data.items); setMore(data.more); lastAt.current = data.items.at(-1)?.createdAt || new Date(0).toISOString();
      setConversations(current => current?.map(item => item.id === activeId ? { ...item, unread: 0 } : item) || current);
    }).catch(e => { if (!stopped) setError(errorText(e, 'Conversation introuvable.')); }).finally(() => { if (!stopped) setThreadLoading(false); });
    const timer = window.setInterval(async () => {
      if (document.visibilityState !== 'visible' || !lastAt.current) return;
      try {
        const data = await chatApi.messages(activeId, { after: lastAt.current });
        if (stopped || !data.items.length) return;
        lastAt.current = data.items.at(-1)!.createdAt;
        setMessages(current => [...current, ...data.items.filter(item => !current.some(row => row.id === item.id))]);
      } catch { /* offline: next time */ }
    }, THREAD_EVERY_MS);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [activeId]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'end' }); }, [messages.length, activeId]);

  const active = conversations?.find(item => item.id === activeId) || null;
  useEffect(() => { if (activeId && conversations && !active) chatApi.get(activeId).then(conversation => setConversations(current => current && !current.some(item => item.id === conversation.id) ? [conversation, ...current] : current)).catch(() => undefined); }, [activeId, conversations, active]);
  const needContacts = useCallback(() => { if (!contacts) chatApi.contacts().then(setContacts).catch(() => setContacts([])); }, [contacts]);

  const send = async (event?: React.FormEvent) => {
    event?.preventDefault();
    const body = draft.trim();
    if (!body || !activeId || sending) return;
    setSending(true); setError('');
    try {
      const message = await chatApi.send(activeId, body);
      lastAt.current = message.createdAt;
      setMessages(current => [...current, message]); setDraft('');
      setConversations(current => current ? [...current.map(item => item.id === activeId ? { ...item, last: { authorId: message.authorId, authorName: message.authorName, body: message.body, createdAt: message.createdAt }, lastMessageAt: message.createdAt } : item)].sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt)) : current);
    } catch (e) { setError(errorText(e, 'Message non envoyé.')); }
    finally { setSending(false); }
  };
  const older = async () => {
    if (!messages.length) return;
    try { const data = await chatApi.messages(activeId, { before: messages[0].createdAt }); setMessages(current => [...data.items, ...current]); setMore(data.more); }
    catch (e) { setError(errorText(e, 'Chargement impossible.')); }
  };
  const run = async (action: () => Promise<ChatConversation | void>, then?: (conversation?: ChatConversation | void) => void) => {
    setError('');
    try { const result = await action(); then?.(result); await loadList(); }
    catch (e) { setError(errorText(e, 'Action impossible.')); }
  };
  const startDirect = (userId: string) => run(() => chatApi.open({ kind: 'DIRECT', userId }), conversation => conversation && open(conversation.id));
  const startSupport = () => run(() => chatApi.open({ kind: 'SUPPORT' }), conversation => conversation && open(conversation.id));
  // Without a name, the group is named after its first members.
  const groupName = () => groupTitle.trim() || (() => { const names = picked.map(id => contacts?.find(contact => contact.id === id)?.name.split(' ')[0]).filter(Boolean) as string[]; return (names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '')).slice(0, 80) || t('Groupe'); })();
  const createGroup = () => run(() => chatApi.open({ kind: 'GROUP', title: groupName(), memberIds: picked }), conversation => { setGroupTitle(''); setPicked([]); if (conversation) open(conversation.id); });
  const addMembers = () => run(() => chatApi.addMembers(activeId, picked), () => { setPicked([]); setPanel(''); });
  const leave = () => { if (window.confirm(t('Quitter ce groupe ? Vous ne recevrez plus ses messages.'))) void run(async () => { await chatApi.leave(activeId); }, () => open('')); };
  const remove = async (message: ChatMessage) => {
    if (!window.confirm(t('Supprimer ce message pour tout le monde ?'))) return;
    try { await chatApi.remove(message.id); setMessages(current => current.map(item => item.id === message.id ? { ...item, deleted: true, body: '' } : item)); }
    catch (e) { setError(errorText(e, 'Suppression impossible.')); }
  };
  const toggle = (id: string) => setPicked(current => current.includes(id) ? current.filter(item => item !== id) : [...current, id]);

  const shown = useMemo(() => (conversations || []).filter(item => item.title.toLowerCase().includes(filter.trim().toLowerCase())), [conversations, filter]);
  const hasSupport = conversations?.some(item => item.kind === 'SUPPORT' && !item.title.startsWith('Support ·'));
  const myId = user?.userId || messages.find(item => item.mine)?.authorId || '';
  const others = active?.members.filter(member => member.userId !== myId) || [];
  // "Seen" under my last message of a one-to-one conversation.
  const lastMine = [...messages].reverse().find(item => item.mine && !item.deleted);
  const seen = active?.kind === 'DIRECT' && lastMine && others[0]?.readAt && others[0].readAt >= lastMine.createdAt;
  const memberIds = new Set(active?.members.map(member => member.userId) || []);

  const list = <section aria-label={t('Conversations')} className={`flex min-h-0 min-w-0 flex-col border-slate-200 bg-white lg:border-r ${activeId && narrow ? 'hidden' : 'flex'}`}>
    <div className="max-h-[80%] shrink-0 space-y-3 overflow-y-auto border-b border-slate-100 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className={`flex items-center gap-2 font-black text-slate-900 ${widget ? 'text-lg' : 'text-xl'}`}><MessagesSquare className="h-6 w-6 text-emerald-700" />{t('Messagerie')}</h2>
        {widget && <div className="flex items-center gap-1">
          <Link to={activeId ? `/messages?c=${activeId}` : '/messages'} onClick={onClose} aria-label={t('Ouvrir la messagerie en grand')} title={t('Ouvrir en grand')} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><Maximize2 className="h-4 w-4" /></Link>
          <button type="button" onClick={onClose} aria-label={t('Fermer la messagerie')} title={t('Fermer')} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>}
      </div>
      <div className="grid grid-cols-3 gap-2">
        <button type="button" onClick={() => { setPanel(panel === 'direct' ? '' : 'direct'); setPicked([]); needContacts(); }} className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl border text-xs font-semibold ${panel === 'direct' ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-200 text-slate-700 hover:border-emerald-300'}`}><MessageSquarePlus className="h-4 w-4" />{t('Message')}</button>
        <button type="button" onClick={() => { setPanel(panel === 'group' ? '' : 'group'); setPicked([]); needContacts(); }} className={`flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl border text-xs font-semibold ${panel === 'group' ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-200 text-slate-700 hover:border-emerald-300'}`}><Users className="h-4 w-4" />{t('Groupe')}</button>
        <button type="button" onClick={startSupport} title={supportAgent ? t('Votre propre conversation avec les administrateurs') : t('Une question, un problème : les administrateurs vous répondent')} className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:border-rose-300"><LifeBuoy className="h-4 w-4 text-rose-600" />{hasSupport ? t('Support') : t('Aide')}</button>
      </div>
      {panel === 'direct' && <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3"><div className="mb-2 flex items-center justify-between"><p className="text-sm font-semibold text-slate-800">{t('Écrire à…')}</p><button type="button" onClick={() => { setPanel(''); setPicked([]); }} aria-label={t('Fermer la recherche')} title={t('Fermer')} className="rounded-lg p-1.5 text-slate-500 hover:bg-white hover:text-slate-800"><X className="h-4 w-4" /></button></div><PeoplePicker contacts={contacts} selected={[]} onToggle={startDirect} multiple={false} /></div>}
      {panel === 'group' && <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
        <div className="flex items-center justify-between"><p className="text-sm font-semibold text-slate-800">{t('Nouveau groupe')}</p><button type="button" onClick={() => { setPanel(''); setPicked([]); }} aria-label={t('Fermer la création du groupe')} title={t('Fermer')} className="rounded-lg p-1.5 text-slate-500 hover:bg-white hover:text-slate-800"><X className="h-4 w-4" /></button></div>
        <label className="block text-sm font-semibold text-slate-800">{t('Nom du groupe')} <span className="font-normal text-slate-500">{t('(facultatif)')}</span><input value={groupTitle} maxLength={80} onChange={e => setGroupTitle(e.target.value)} placeholder={t('Ex. Enseignants du primaire')} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-base font-normal sm:text-sm" /></label>
        <PeoplePicker contacts={contacts} selected={picked} onToggle={toggle} multiple />
        <button type="button" disabled={!picked.length} onClick={createGroup} className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 font-semibold text-white disabled:opacity-50"><Users className="h-4 w-4" />{picked.length ? t('Créer le groupe ({0} personnes avec vous)', [picked.length + 1]) : t('Choisissez les membres')}</button>
        <p className="text-xs text-slate-500">{t('Tous les membres voient les messages du groupe et peuvent répondre.')}</p>
      </div>}
      {!panel && <label className="relative block"><Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" /><span className="sr-only">{t('Rechercher une conversation')}</span>
        <input value={filter} onChange={e => setFilter(e.target.value)} placeholder={t('Rechercher une conversation…')} className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 ps-9 pe-3 text-base sm:text-sm" /></label>}
    </div>
    <ul className="min-h-0 flex-1 overflow-y-auto p-2">
      {conversations === null ? <li className="p-6 text-center text-sm text-slate-500">{t('Chargement…')}</li>
        : !shown.length ? <li className="p-6 text-center text-sm text-slate-500">{conversations.length ? t('Aucune conversation ne correspond.') : t('Aucune conversation. Écrivez à quelqu’un, créez un groupe ou demandez de l’aide au support.')}</li>
        : shown.map(item => <li key={item.id}>
          <button type="button" onClick={() => open(item.id)} aria-current={item.id === activeId ? 'true' : undefined} className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-start ${item.id === activeId ? 'bg-emerald-50 ring-1 ring-emerald-200' : 'hover:bg-slate-50'}`}>
            <Avatar conversation={item} myId={myId} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline justify-between gap-2"><span className={`truncate text-sm ${item.unread ? 'font-black text-slate-900' : 'font-semibold text-slate-800'}`}>{shownTitle(item.title)}</span>{item.last && <span className="shrink-0 text-[11px] text-slate-500">{shortDate(item.last.createdAt)}</span>}</span>
              <span className="flex items-center justify-between gap-2"><span className={`truncate text-xs ${item.unread ? 'font-semibold text-slate-800' : 'text-slate-500'}`}>{item.last ? `${item.kind === 'GROUP' || item.kind === 'SUPPORT' ? `${item.last.authorName.split(' ')[0]} : ` : ''}${item.last.body}` : item.kind === 'GROUP' ? t('{0} membres', [item.members.length]) : t('Nouvelle conversation')}</span>
                {(item.unread || 0) > 0 && item.id !== activeId && <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white">{item.unread}</span>}</span>
            </span>
          </button></li>)}
    </ul>
  </section>;

  const thread = <section aria-label={active ? t('Conversation : {0}', [shownTitle(active.title)]) : t('Conversation')} data-back-layer={activeId && narrow ? (widget ? 'chat-widget-thread' : 'chat-thread') : undefined} className={`min-h-0 min-w-0 flex-col bg-slate-50 ${activeId || !narrow ? 'flex' : 'hidden'}`}>
    {!activeId ? <div className="m-auto max-w-sm p-8 text-center text-sm text-slate-500"><MessagesSquare className="mx-auto mb-3 h-10 w-10 text-emerald-600/60" />{t('Choisissez une conversation, ou commencez-en une : un message à une personne, un groupe, ou le support pour une question sur l’application.')}</div> : <>
      <header className={`flex items-center border-b border-slate-200 bg-white py-2.5 ${widget ? 'gap-1.5 px-2' : 'gap-3 px-3'}`}>
        {narrow && <button type="button" onClick={() => open('')} aria-label={t('Retour')} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"><ArrowLeft className="h-5 w-5" /></button>}
        {active && <Avatar conversation={active} myId={myId} />}
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-bold text-slate-900">{active ? shownTitle(active.title) : '…'}</h3>
          <p className="truncate text-xs text-slate-500">{active?.kind === 'GROUP' ? t('{0} membres', [active.members.length]) : active?.kind === 'SUPPORT' ? (supportAgent ? t('Demande d’aide : répondez ici') : t('Les administrateurs vous répondent ici')) : ''}</p>
        </div>
        {active?.kind === 'GROUP' && <>
          <button type="button" onClick={() => setPanel(panel === 'members' ? '' : 'members')} aria-label={t('Membres du groupe')} title={t('Membres du groupe')} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"><Users className="h-5 w-5" /></button>
          {active.canManage && <button type="button" onClick={() => { setPanel(panel === 'add' ? '' : 'add'); setPicked([]); needContacts(); }} aria-label={t('Ajouter des personnes')} title={t('Ajouter des personnes')} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"><UserPlus className="h-5 w-5" /></button>}
          <button type="button" onClick={leave} aria-label={t('Quitter le groupe')} title={t('Quitter le groupe')} className="rounded-lg p-2 text-slate-600 hover:bg-rose-50 hover:text-rose-700"><LogOut className="h-5 w-5" /></button>
        </>}
        {widget && <button type="button" onClick={onClose} aria-label={t('Fermer la messagerie')} title={t('Fermer')} className="rounded-lg p-2 text-slate-600 hover:bg-slate-100"><X className="h-5 w-5" /></button>}
      </header>
      {panel === 'members' && active && <div className="border-b border-slate-200 bg-white p-3"><div className="mb-2 flex items-center justify-between"><p className="text-sm font-semibold">{t('Membres')}</p><button type="button" onClick={() => setPanel('')} aria-label={t('Fermer la liste des membres')} className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
        <ul className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto">{active.members.map(member => <li key={member.userId} className="flex items-center gap-1.5 rounded-full bg-slate-100 py-0.5 ps-0.5 pe-2.5 text-xs text-slate-700"><PersonPhoto userId={member.userId} photo={member.photo} name={member.name} className="h-6 w-6 text-[9px]" />{member.name}</li>)}</ul></div>}
      {panel === 'add' && active && <div className="space-y-2 border-b border-slate-200 bg-white p-3">
        <div className="flex items-center justify-between"><p className="text-sm font-semibold">{t('Ajouter au groupe')}</p><button type="button" onClick={() => setPanel('')} aria-label={t('Fermer l’ajout de personnes')} className="rounded p-1 text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
        <PeoplePicker contacts={contacts?.filter(contact => !memberIds.has(contact.id)) ?? null} selected={picked} onToggle={toggle} multiple />
        <button type="button" disabled={!picked.length} onClick={addMembers} className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 text-sm font-semibold text-white disabled:opacity-50"><UserPlus className="h-4 w-4" />{t('Ajouter ({0})', [picked.length])}</button>
      </div>}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-4 sm:px-5" aria-live="polite">
        {more && <div className="mb-3 text-center"><button type="button" onClick={older} className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-600 hover:border-emerald-300">{t('Messages plus anciens')}</button></div>}
        {threadLoading ? <p className="p-6 text-center text-sm text-slate-500">{t('Chargement…')}</p>
          : !messages.length ? <p className="p-6 text-center text-sm text-slate-500">{active?.kind === 'SUPPORT' && !supportAgent ? t('Décrivez votre question ou votre problème : un administrateur vous répond ici.') : t('Aucun message. Écrivez le premier.')}</p>
          : <ol className="space-y-1.5">{messages.map((message, index) => {
            const previous = messages[index - 1];
            const newDay = !previous || new Date(previous.createdAt).toDateString() !== new Date(message.createdAt).toDateString();
            const showName = !message.mine && active?.kind !== 'DIRECT' && (newDay || previous?.authorId !== message.authorId);
            const author = active?.members.find(member => member.userId === message.authorId);
            return <li key={message.id}>
              {newDay && <p className="my-3 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-400">{day(message.createdAt)}</p>}
              <div className={`group flex items-end gap-1.5 ${message.mine ? 'justify-end' : 'justify-start'}`}>
                {message.mine && !message.deleted && <button type="button" onClick={() => remove(message)} aria-label={t('Supprimer ce message')} title={t('Supprimer')} className="rounded p-1 text-slate-400 opacity-0 hover:text-rose-600 focus:opacity-100 group-hover:opacity-100"><Trash2 className="h-3.5 w-3.5" /></button>}
                {!message.mine && active?.kind !== 'DIRECT' && (showName ? <PersonPhoto userId={message.authorId} photo={author?.photo} name={message.authorName} className="mb-0.5 h-7 w-7 self-start text-[10px]" /> : <span aria-hidden="true" className="w-7 shrink-0" />)}
                <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-sm shadow-sm sm:max-w-[70%] ${message.deleted ? 'border border-dashed border-slate-300 bg-transparent italic text-slate-400' : message.mine ? 'rounded-ee-md bg-emerald-700 text-white' : 'rounded-es-md bg-white text-slate-800'}`}>
                  {showName && <p className="mb-0.5 text-xs font-bold text-emerald-800">{message.authorName}</p>}
                  <p className="whitespace-pre-wrap break-words">{message.deleted ? t('Message supprimé') : message.body}</p>
                  <p className={`mt-0.5 text-end text-[10px] ${message.mine && !message.deleted ? 'text-white/70' : 'text-slate-400'}`}>{time(message.createdAt)}</p>
                </div>
              </div>
              {message === lastMine && seen && <p className="mt-0.5 flex items-center justify-end gap-1 text-[11px] text-slate-500"><CheckCheck className="h-3.5 w-3.5 text-sky-600" />{t('Vu')}</p>}
            </li>;
          })}</ol>}
        <div ref={bottom} />
      </div>
      {error && <p role="alert" className="mx-3 mb-2 rounded-xl bg-rose-50 p-2.5 text-sm text-rose-700">{error}</p>}
      <form onSubmit={send} className="flex items-end gap-2 border-t border-slate-200 bg-white p-3">
        <label className="min-w-0 flex-1"><span className="sr-only">{t('Votre message')}</span>
          <textarea value={draft} rows={1} maxLength={4000} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !narrow) { e.preventDefault(); void send(); } }}
            placeholder={t('Écrire un message…')} className="max-h-40 min-h-11 w-full resize-none rounded-xl border border-slate-300 px-3 py-2.5 text-base sm:text-sm" style={{ fieldSizing: 'content' } as React.CSSProperties} /></label>
        <button type="submit" disabled={!draft.trim() || sending} aria-label={t('Envoyer')} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-700 text-white disabled:opacity-40"><Send className="h-5 w-5" /></button>
      </form>
    </>}
  </section>;

  if (widget) return <div className="relative grid h-full grid-cols-[minmax(0,1fr)] overflow-hidden">
    {error && !activeId && <p role="alert" className="absolute bottom-3 left-3 right-3 z-10 rounded-xl bg-rose-50 p-2.5 text-sm text-rose-700 shadow">{error}</p>}
    {list}{thread}
  </div>;
  return <div ref={box} style={{ height }} className="relative -m-4 grid grid-cols-[minmax(0,1fr)] overflow-hidden sm:-m-6 lg:grid-cols-[340px_minmax(0,1fr)]">
    {error && !activeId && <p role="alert" className="absolute bottom-24 left-1/2 z-10 -translate-x-1/2 rounded-xl bg-rose-50 p-2.5 text-sm text-rose-700 shadow">{error}</p>}
    {list}
    {thread}
  </div>;
}
