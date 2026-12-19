import { useEffect, useState } from 'react';
import { Check, Clock3, Inbox, Plus, Send, Undo2, UserRound, X } from 'lucide-react';
import { requestsApi, type Contact, type StaffRequest } from '../services/api';
import { useLiveReload } from '../live/LiveContext';
import { locale, t, translateMessage } from '../i18n/index';

const STATUS: Record<StaffRequest['status'], { label: string; tone: string }> = {
  PENDING: { label: 'En attente', tone: 'bg-amber-100 text-amber-800 border-amber-200' },
  APPROVED: { label: 'Acceptée', tone: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  REJECTED: { label: 'Refusée', tone: 'bg-rose-100 text-rose-800 border-rose-200' },
  CANCELLED: { label: 'Retirée', tone: 'bg-slate-100 text-slate-600 border-slate-200' },
};
const FILTERS = [{ key: 'PENDING', label: 'En attente' }, { key: '', label: 'Toutes' }, { key: 'APPROVED', label: 'Acceptées' }, { key: 'REJECTED', label: 'Refusées' }];
const money = (value: number) => `${value.toLocaleString('fr-FR').replace(/[  ]/g, ' ')} F`;
const errorText = (error: any, fallback: string) => error?.response?.data?.message ? translateMessage(error.response.data.message) : t(fallback);
const date = (value: string) => new Date(value).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const EMPTY_FORM = { kind: 'OTHER', title: '', amount: '', message: '', recipientId: '', leaveType: 'PERSONNELLE', leaveStart: '', leaveEnd: '' };
const day = (value?: string | null) => value ? new Date(value).toLocaleDateString(locale(), { timeZone: 'UTC' }) : '';

/**
 * Requests: anyone asks the direction or one person they can reach, who accepts or refuses with a note.
 * An answer is only a reply: the person who agrees then does the action on the usual screens.
 */
export function RequestsPage() {
  const [items, setItems] = useState<StaffRequest[]>([]);
  const [kinds, setKinds] = useState<Record<string, string>>({});
  const [leaveTypes, setLeaveTypes] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(0);
  const [canDecide, setCanDecide] = useState(false);
  const [filter, setFilter] = useState('PENDING');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [sending, setSending] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');

  const load = async (background = false) => {
    try {
      const data = await requestsApi.list(filter);
      setItems(data.items); setKinds(data.kinds); setLeaveTypes(data.leaveTypes || {}); setPending(data.pending); setCanDecide(data.canDecide);
      if (!background) setError('');
      // The staff starts with the form; the direction with the list.
      if (!background && !data.canDecide && !data.items.length && filter === 'PENDING') setFormOpen(true);
    } catch (e) { if (!background) setError(errorText(e, 'Chargement impossible.')); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveReload(() => load(true), ['requests']);
  useEffect(() => { if (formOpen && !contacts) requestsApi.recipients().then(data => setContacts(data.accounts)).catch(() => setContacts([])); }, [formOpen, contacts]);
  // Accounts grouped by role, for the recipient list.
  const contactGroups = (contacts || []).reduce<Record<string, Contact[]>>((groups, contact) => { const key = contact.label || t('Autres'); (groups[key] ||= []).push(contact); return groups; }, {});
  const recipientName = contacts?.find(contact => contact.id === form.recipientId)?.name;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSending(true); setError(''); setNotice('');
    try {
      const { leaveType, leaveStart, leaveEnd, ...rest } = form;
      const created = await requestsApi.create({ ...rest, recipientId: form.recipientId || undefined, ...(form.kind === 'LEAVE' ? { leaveType, leaveStart, leaveEnd: leaveEnd || leaveStart } : {}) });
      setForm(EMPTY_FORM); setFormOpen(false);
      setNotice(t('Demande {0} envoyée à {1}. Vous serez prévenu(e) de la réponse.', [created.requestNumber, created.recipientName || t('la direction')]));
      if (filter !== 'PENDING' && filter !== '') setFilter('PENDING'); else await load(true);
    } catch (e) { setError(errorText(e, 'Envoi impossible.')); }
    finally { setSending(false); }
  };
  const act = async (id: string, run: () => Promise<StaffRequest>, done: string | ((result: StaffRequest) => string)) => {
    setBusy(id); setError(''); setNotice('');
    try { const result = await run(); setNotice(typeof done === 'function' ? done(result) : done); await load(true); }
    catch (e) { setError(errorText(e, 'Action impossible.')); await load(true); }
    finally { setBusy(''); }
  };

  const showAmount = ['DISCOUNT', 'CANCELLATION', 'EXPENSE'].includes(form.kind);
  return <div className="mx-auto max-w-4xl space-y-5">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold text-slate-900"><Inbox className="h-7 w-7 text-emerald-700" />{t('Demandes')}</h1>
        <p className="mt-1 text-sm text-slate-600">{canDecide
          ? t('Adressez une demande à la direction ou à une personne, et répondez à celles qui vous sont adressées. L’auteur est prévenu de la réponse.')
          : t('Adressez une demande à la direction ou à une personne (comptabilité…). Vous êtes prévenu(e) de la réponse.')}</p>
        <p className="mt-1 text-xs text-slate-500">{t('Une réponse ne modifie aucune facture ni aucun paiement : la personne qui accepte fait ensuite l’opération elle-même.')}</p>
      </div>
      {!formOpen && <button type="button" onClick={() => setFormOpen(true)} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 font-semibold text-white hover:bg-emerald-800"><Plus className="h-5 w-5" />{t('Nouvelle demande')}</button>}
    </div>

    {formOpen && <form onSubmit={submit} className="space-y-3 rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between"><h2 className="font-bold text-slate-900">{t('Nouvelle demande')}</h2><button type="button" onClick={() => setFormOpen(false)} aria-label={t('Fermer le formulaire')} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
      <label className="block text-sm font-medium">{t('Destinataire')}<select value={form.recipientId} onChange={e => setForm({ ...form, recipientId: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3">
        <option value="">{t('La direction (directeur ou administrateur)')}</option>
        {contacts === null && <option disabled>{t('Chargement des personnes…')}</option>}
        {Object.entries(contactGroups).map(([label, people]) => <optgroup key={label} label={label.charAt(0).toUpperCase() + label.slice(1)}>{people.map(contact => <option key={contact.id} value={contact.id}>{contact.name}</option>)}</optgroup>)}
      </select></label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">{t('Type')}<select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3">{Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}</select></label>
        {form.kind === 'LEAVE' && <label className="text-sm font-medium">{t('Type d’absence')}<select value={form.leaveType} onChange={e => setForm({ ...form, leaveType: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-3">{Object.entries(leaveTypes).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}</select></label>}
        {form.kind === 'LEAVE' && <label className="text-sm font-medium">{t('Du')}<input type="date" required value={form.leaveStart} onChange={e => setForm({ ...form, leaveStart: e.target.value, leaveEnd: form.leaveEnd && form.leaveEnd >= e.target.value ? form.leaveEnd : e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 p-3" /></label>}
        {form.kind === 'LEAVE' && <label className="text-sm font-medium">{t('Au (inclus)')}<input type="date" required min={form.leaveStart} value={form.leaveEnd} onChange={e => setForm({ ...form, leaveEnd: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 p-3" /></label>}
        {form.kind === 'LEAVE' && !form.recipientId && <p className="text-xs text-slate-500 sm:col-span-2">{t('Une fois accordée par la direction, vos jours de travail de cette période sont notés « Excusé » dans le pointage.')}</p>}
        {showAmount && <label className="text-sm font-medium">{t('Montant (facultatif)')}<input inputMode="numeric" value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value.replace(/[^\d\s]/g, '') })} placeholder={t('Ex. 10 000')} className="mt-1 w-full rounded-lg border border-slate-300 p-3" /></label>}
      </div>
      <label className="block text-sm font-medium">{t('Objet')}<input required minLength={3} maxLength={120} value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder={t('Ex. Remise pour la famille Diop')} className="mt-1 w-full rounded-lg border border-slate-300 p-3" /></label>
      <label className="block text-sm font-medium">{t('Détails (facultatif)')}<textarea maxLength={2000} rows={3} value={form.message} onChange={e => setForm({ ...form, message: e.target.value })} placeholder={t('Élève, facture, raison…')} className="mt-1 w-full rounded-lg border border-slate-300 p-3" /></label>
      <button disabled={sending} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-emerald-700 px-5 font-semibold text-white disabled:opacity-50"><Send className="h-4 w-4" />{sending ? t('Envoi…') : t('Envoyer à {0}', [recipientName || t('la direction')])}</button>
    </form>}

    {error && <p role="alert" className="rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

    <div className="flex flex-wrap gap-2" role="tablist" aria-label={t('Filtrer les demandes')}>
      {FILTERS.map(item => <button key={item.key} type="button" role="tab" aria-selected={filter === item.key} onClick={() => setFilter(item.key)}
        className={`rounded-full border px-4 py-2 text-sm font-semibold ${filter === item.key ? 'border-emerald-700 bg-emerald-700 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-emerald-300'}`}>
        {t(item.label)}{item.key === 'PENDING' && pending > 0 && <span className={`ms-2 rounded-full px-2 text-xs ${filter === item.key ? 'bg-white/25' : 'bg-amber-100 text-amber-800'}`}>{pending}</span>}
      </button>)}
    </div>

    {loading ? <p className="p-8 text-center text-sm text-slate-500">{t('Chargement…')}</p>
      : !items.length ? <p className="rounded-2xl border border-dashed border-slate-300 bg-white/60 p-10 text-center text-sm text-slate-500">{filter === 'PENDING' ? t('Aucune demande en attente.') : t('Aucune demande.')}</p>
      : <ul className="space-y-3">{items.map(item => {
        const status = STATUS[item.status];
        return <li key={item.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t(kinds[item.kind] || item.kind)} · {item.requestNumber}</p>
              <h2 className="mt-1 text-base font-bold text-slate-900">{item.title}</h2>
              <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-500"><Clock3 className="h-3.5 w-3.5" />{item.authorName} · {date(item.createdAt)}</p>
              <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-600"><UserRound className="h-3.5 w-3.5" />{t('À :')} {item.toMe ? <strong className="text-emerald-800">{t('vous')}</strong> : item.recipientName || t('la direction')}</p>
            </div>
            <div className="flex items-center gap-2">
              {item.amount != null && <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-sm font-bold text-slate-800">{money(item.amount)}</span>}
              <span className={`rounded-full border px-3 py-1 text-xs font-bold ${status.tone}`}>{t(status.label)}</span>
            </div>
          </div>
          {item.kind === 'LEAVE' && item.leaveStart && <p className="mt-2 text-sm font-medium text-slate-800">{t(leaveTypes[item.leaveType || ''] || item.leaveType || '')} · {item.leaveStart === item.leaveEnd ? t('le {0}', [day(item.leaveStart)]) : t('du {0} au {1}', [day(item.leaveStart), day(item.leaveEnd)])}</p>}
          {item.message && <p className="mt-3 whitespace-pre-line text-sm text-slate-700">{item.message}</p>}
          {item.decidedByName && item.status !== 'PENDING' && <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-700"><strong>{t(status.label)}</strong> {t('par {0}', [item.decidedByName])}{item.decidedAt ? ` · ${date(item.decidedAt)}` : ''}{item.decisionNote ? ` — ${item.decisionNote}` : ''}</p>}
          {item.canAnswer && <div className="mt-4 space-y-2 border-t border-slate-100 pt-4">
            <label className="block text-sm font-medium">{t('Réponse (obligatoire pour un refus)')}<textarea rows={2} maxLength={1000} value={notes[item.id] || ''} onChange={e => setNotes({ ...notes, [item.id]: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5" /></label>
            <div className="grid grid-cols-2 gap-2 sm:flex">
              <button type="button" disabled={busy === item.id} onClick={() => act(item.id, () => requestsApi.decide(item.id, 'APPROVED', notes[item.id] || ''), r => t('Demande {0} acceptée.', [item.requestNumber]) + (r.excusedDays?.length ? ' ' + t('{0} jour(s) notés « Excusé » dans le pointage.', [r.excusedDays.length]) : ''))} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-5 font-semibold text-white disabled:opacity-50"><Check className="h-5 w-5" />{t('Accepter')}</button>
              <button type="button" disabled={busy === item.id} onClick={() => { if (!(notes[item.id] || '').trim()) { setError(t('Indiquez le motif du refus dans la réponse.')); return; } void act(item.id, () => requestsApi.decide(item.id, 'REJECTED', notes[item.id] || ''), t('Demande {0} refusée.', [item.requestNumber])); }} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-rose-300 bg-white px-5 font-semibold text-rose-700 disabled:opacity-50"><X className="h-5 w-5" />{t('Refuser')}</button>
            </div>
          </div>}
          {item.mine && item.status === 'PENDING' && <button type="button" disabled={busy === item.id} onClick={() => act(item.id, () => requestsApi.cancel(item.id), t('Demande {0} retirée.', [item.requestNumber]))} className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-rose-700 disabled:opacity-50"><Undo2 className="h-4 w-4" />{t('Retirer ma demande')}</button>}
        </li>;
      })}</ul>}
  </div>;
}
