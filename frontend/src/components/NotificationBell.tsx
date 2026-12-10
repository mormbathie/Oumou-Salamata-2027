import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Bell, BellRing, CheckCheck, Settings, Smartphone, X } from 'lucide-react';
import { disablePush, enablePush, pushState, type PushState } from '../live/push';
import { inboxApi, type InboxItem } from '../services/api';
import { useLive } from '../live/LiveContext';
import { locale, t, translateMessage } from '../i18n/index';

const CATEGORY_COLORS: Record<string, string> = {
  finances: 'bg-emerald-500', eleves: 'bg-sky-500', presences: 'bg-rose-500', notes: 'bg-violet-500',
  compte: 'bg-slate-500', administration: 'bg-slate-700', demandes: 'bg-orange-500', messages: 'bg-teal-500', securite: 'bg-red-700',
};

function when(value: string) {
  const date = new Date(value);
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return t('à l’instant');
  if (minutes < 60) return t('il y a {0} min', [minutes]);
  if (minutes < 24 * 60) return t('il y a {0} h', [Math.round(minutes / 60)]);
  return date.toLocaleDateString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** The bell of the header: what was done that concerns the signed-in account. */
export function NotificationBell({ tone = 'light' }: { tone?: 'light' | 'plain' }) {
  const { unread, setUnread } = useLive();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<InboxItem[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  const load = async () => {
    setLoading(true); setError('');
    try { const data = await inboxApi.list(); setItems(data.items); setMore(data.more); setUnread(data.unread); }
    catch { setError(t('Notifications indisponibles pour le moment.')); }
    finally { setLoading(false); }
  };
  // While the list is open, a new notification appears in it.
  useEffect(() => { if (open) load(); }, [open, unread]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !panel.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);

  const older = async () => {
    const last = items[items.length - 1];
    if (!last) return;
    try { const data = await inboxApi.list({ before: last.createdAt }); setItems([...items, ...data.items]); setMore(data.more); } catch { setError(t('Chargement impossible.')); }
  };
  const readAll = async () => {
    try { const { unread: left } = await inboxApi.read({ all: true }); setUnread(left); setItems(items.map(item => ({ ...item, readAt: item.readAt || new Date().toISOString() }))); } catch { setError(t('Action impossible.')); }
  };
  const openItem = async (item: InboxItem) => {
    if (!item.readAt) {
      setItems(items.map(row => row.id === item.id ? { ...row, readAt: new Date().toISOString() } : row));
      inboxApi.read({ ids: [item.id] }).then(result => setUnread(result.unread)).catch(() => undefined);
    }
    if (item.link) { setOpen(false); navigate(item.link); }
  };

  const label = unread ? t('Notifications : {0} non lue(s)', [unread]) : t('Notifications');
  return <div className="relative">
    <button ref={button} type="button" onClick={() => setOpen(value => !value)} aria-label={label} title={label} aria-expanded={open}
      className={`relative flex items-center justify-center ${tone === 'light' ? 'h-10 w-10 rounded-xl border border-slate-200 bg-white text-slate-600 hover:border-emerald-200 hover:text-emerald-700' : 'h-11 w-11 rounded-full bg-slate-100 text-slate-700'}`}>
      <Bell className="h-5 w-5" />
      {unread > 0 && <span className="absolute -end-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold text-white ring-2 ring-white">{unread > 99 ? '99+' : unread}</span>}
    </button>
    {open && <div ref={panel} role="dialog" aria-label={t('Notifications')} className="fixed inset-x-2 top-16 z-[80] flex max-h-[80dvh] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:absolute sm:inset-x-auto sm:end-0 sm:top-12 sm:w-[24rem]">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div><h2 className="font-bold text-slate-900">{t('Notifications')}</h2><p className="text-xs text-slate-500">{unread ? t('{0} non lue(s)', [unread]) : t('Tout est lu')}</p></div>
        <div className="flex items-center gap-1">
          {unread > 0 && <button type="button" onClick={readAll} title={t('Tout marquer comme lu')} aria-label={t('Tout marquer comme lu')} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-emerald-700"><CheckCheck className="h-5 w-5" /></button>}
          <button type="button" onClick={() => { setOpen(false); navigate('/profile#notifications'); }} title={t('Choisir mes notifications')} aria-label={t('Choisir mes notifications')} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-emerald-700"><Settings className="h-5 w-5" /></button>
          <button type="button" onClick={() => setOpen(false)} aria-label={t('Fermer')} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {error && <p role="alert" className="m-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
        {!items.length && !loading && !error && <p className="p-8 text-center text-sm text-slate-500">{t('Aucune notification pour le moment.')}</p>}
        {!items.length && loading && <p className="p-8 text-center text-sm text-slate-500">{t('Chargement…')}</p>}
        <ul className="divide-y divide-slate-100">{items.map(item => <li key={item.id}>
          <button type="button" onClick={() => openItem(item)} className={`flex w-full gap-3 px-4 py-3 text-start hover:bg-emerald-50/60 ${item.readAt ? '' : 'bg-emerald-50/40'}`}>
            <span aria-hidden="true" className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${item.readAt ? 'bg-slate-200' : CATEGORY_COLORS[item.category] || 'bg-emerald-500'}`} />
            <span className="min-w-0 flex-1">
              {/* Titles and texts are written in French by the server. */}
              <span dir="auto" className={`block text-sm ${item.readAt ? 'font-medium text-slate-700' : 'font-bold text-slate-900'}`}>{item.title}</span>
              <span dir="auto" className="mt-0.5 block text-xs leading-relaxed text-slate-600">{item.body}</span>
              <span className="mt-1 block text-[11px] text-slate-400">{when(item.createdAt)}</span>
            </span>
          </button>
        </li>)}</ul>
        <PushToggle compact />
        {more && <button type="button" onClick={older} className="w-full border-t border-slate-100 py-3 text-sm font-semibold text-emerald-700 hover:bg-slate-50">{t('Voir les plus anciennes')}</button>}
      </div>
    </div>}
  </div>;
}

const PUSH_TEXT: Record<PushState, string> = {
  on: 'Activées sur cet appareil : vous êtes prévenu(e) même quand l’application est fermée.',
  off: 'Recevez les notifications sur cet appareil, même quand l’application est fermée.',
  denied: 'Les notifications sont bloquées pour ce site. Autorisez-les dans les réglages du navigateur (icône à gauche de l’adresse), puis revenez ici.',
  'install-first': 'Sur iPhone : touchez Partager puis « Sur l’écran d’accueil », ouvrez l’application depuis l’écran d’accueil, puis activez les notifications ici.',
  unsupported: 'Ce navigateur ou ce serveur ne permet pas encore les notifications quand l’application est fermée. La cloche reste disponible.',
};

/** Notifications on this phone or computer, even when the application is closed. */
export function PushToggle({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { pushState().then(setState).catch(() => setState('unsupported')); }, []);
  const change = async (on: boolean) => {
    setBusy(true); setError('');
    try { setState(await (on ? enablePush() : disablePush())); }
    catch (e: any) { setError(e?.response?.data?.message ? translateMessage(e.response.data.message) : t('Activation impossible pour le moment. Réessayez.')); }
    finally { setBusy(false); }
  };
  if (!state) return null;
  if (compact) {
    if (state !== 'off') return null;
    return <button type="button" disabled={busy} onClick={() => change(true)} className="flex w-full items-center gap-2 border-t border-slate-100 bg-emerald-50/60 px-4 py-3 text-start text-sm font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50">
      <BellRing className="h-4 w-4 shrink-0" />{busy ? t('Activation…') : t('Recevoir aussi sur cet appareil, application fermée')}
    </button>;
  }
  return <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="flex items-center gap-2 text-sm font-semibold text-slate-800"><Smartphone className="h-5 w-5 text-emerald-700" />{t('Sur ce téléphone ou cet ordinateur')}</p>
      {state === 'on' && <button type="button" disabled={busy} onClick={() => change(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">{t('Désactiver')}</button>}
      {state === 'off' && <button type="button" disabled={busy} onClick={() => change(true)} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? t('Activation…') : t('Activer')}</button>}
    </div>
    <p className={`mt-2 text-sm ${state === 'on' ? 'text-emerald-700' : 'text-slate-600'}`}>{t(PUSH_TEXT[state])}</p>
    {error && <p role="alert" className="mt-2 text-sm text-rose-700">{error}</p>}
  </div>;
}

/** "Mon profil": the categories of notifications the account receives. */
export function NotificationSettings() {
  const [categories, setCategories] = useState<{ key: string; label: string; enabled: boolean }[] | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const { hash } = useLocation();
  useEffect(() => { inboxApi.settings().then(data => setCategories(data.categories)).catch(() => setError(t('Réglages indisponibles.'))); }, []);
  // Opened from the bell: bring the section into view.
  useEffect(() => { if (hash === '#notifications' && categories) document.getElementById('notifications')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, [hash, Boolean(categories)]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = async (key: string) => {
    if (!categories) return;
    const next = categories.map(row => row.key === key ? { ...row, enabled: !row.enabled } : row);
    setCategories(next); setSaving(true); setMessage(''); setError('');
    try { setCategories((await inboxApi.saveSettings(next.filter(row => !row.enabled).map(row => row.key))).categories); setMessage(t('Préférences enregistrées.')); }
    catch { setCategories(categories); setError(t('Enregistrement impossible. Réessayez.')); }
    finally { setSaving(false); }
  };
  return <section id="notifications" className="scroll-mt-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
    <h3 className="flex items-center gap-2 text-lg font-bold"><Bell className="h-5 w-5 text-emerald-700" />{t('Mes notifications')}</h3>
    <p className="mt-1 text-sm text-slate-600">{t('Choisissez ce que la cloche vous signale. Vous ne recevez que ce qui vous concerne.')}</p>
    <PushToggle />
    {categories && <ul className="mt-4 grid gap-2 sm:grid-cols-2">{categories.map(row => <li key={row.key}>
      <label className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium hover:border-emerald-300">
        <span className="flex items-center gap-2"><span aria-hidden="true" className={`h-2.5 w-2.5 rounded-full ${CATEGORY_COLORS[row.key] || 'bg-emerald-500'}`} />{t(row.label)}</span>
        <input type="checkbox" checked={row.enabled} disabled={saving} onChange={() => toggle(row.key)} className="h-5 w-5 accent-emerald-700" />
      </label>
    </li>)}</ul>}
    {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {message && <p role="status" className="mt-3 text-sm text-emerald-800">{message}</p>}
  </section>;
}
