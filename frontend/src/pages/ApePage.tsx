import { useEffect, useMemo, useState } from 'react';
import { Download, HandCoins, Plus, Undo2 } from 'lucide-react';
import { apeApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { useLiveReload } from '../live/LiveContext';
import { money } from '../config/school';
import { t, locale } from '../i18n/index';

const input = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition disabled:opacity-50';
const primary = `${button} bg-emerald-600 text-white hover:bg-emerald-700`;
const ghost = `${button} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;
const errorText = (error: any, fallback: string) => error?.response?.data?.message || fallback;
const today = () => new Date().toISOString().slice(0, 10);
const dayText = (value: string) => new Date(value).toLocaleDateString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });

/** The parents' association cash book: kept apart from the school's money. No per-family contribution here. */
export function ApePage() {
  const { hasRole } = useAuth();
  const canWrite = hasRole(['ASSOCIATION_PARENTS', 'ADMIN']);
  const [data, setData] = useState<any>(null);
  const [yearId, setYearId] = useState('');
  const [filter, setFilter] = useState<'ALL' | 'IN' | 'OUT'>('ALL');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const blank = (direction: 'IN' | 'OUT' = 'IN') => ({ direction, label: '', amount: '', date: today(), paymentMethod: 'CASH', note: '' });
  const [form, setForm] = useState(blank());
  const load = async () => {
    try { setData(await apeApi.summary(yearId || undefined)); } catch (requestError) { setError(errorText(requestError, t('Impossible de charger la caisse de l’APE.'))); }
  };
  useEffect(() => { void load(); }, [yearId]);
  useLiveReload(() => load());
  const run = async (action: () => Promise<unknown>, success: string) => {
    setError(''); setNotice(''); setBusy(true);
    try { await action(); setNotice(success); await load(); return true; }
    catch (requestError) { setError(errorText(requestError, t('Action impossible.'))); return false; }
    finally { setBusy(false); }
  };
  const entries = useMemo(() => (data?.entries || []).filter((entry: any) => filter === 'ALL' || entry.direction === filter), [data, filter]);
  const methods: Record<string, string> = data?.paymentMethods || {};
  const download = async () => {
    try {
      const blob = await apeApi.export(yearId || undefined);
      const url = URL.createObjectURL(blob), link = document.createElement('a');
      link.href = url; link.download = 'caisse-ape.xlsx'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { setError(t('Export impossible. Réessayez.')); }
  };
  const cancel = (entry: any) => {
    const reason = window.prompt(t('Motif de l’annulation de {0} (5 caractères au moins) :', [entry.number]));
    if (reason === null) return;
    void run(() => apeApi.cancelEntry(entry.id, reason), t('Opération annulée.'));
  };
  return <div className="mx-auto max-w-6xl space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold text-slate-800"><HandCoins className="h-6 w-6 text-emerald-600"/>{t('Caisse de l’APE')}</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-500">{t('L’argent de l’association des parents d’élèves est tenu à part : il n’entre ni dans les paiements, ni dans la caisse, ni dans les clôtures de l’école. La ligne APE reste sur les factures de l’école ; son reversement à l’APE se saisit ici comme une entrée.')}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {data && <select value={yearId || data.year.id} onChange={event => setYearId(event.target.value)} className={`${input} w-auto`} aria-label={t('Année scolaire')}>
          {data.years.map((year: any) => <option key={year.id} value={year.id}>{year.name}</option>)}
        </select>}
        <button type="button" onClick={() => void download()} className={ghost}><Download className="h-4 w-4"/>{t('Excel')}</button>
      </div>
    </div>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {data && <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      {[[t('Entrées'), data.totals.income, 'text-emerald-700'], [t('Dépenses'), data.totals.expenses, 'text-rose-700'], [t('Solde de la caisse'), data.totals.balance, data.totals.balance < 0 ? 'text-rose-700' : 'text-slate-900']].map(([label, value, color]) =>
        <div key={String(label)} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p><p className={`mt-1 text-2xl font-bold ${color}`}>{money(Number(value))}</p></div>)}
    </div>}
    {canWrite && <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-slate-800">{t('Nouvelle opération')}</h3>
        <div className="flex gap-1 rounded-lg bg-slate-100 p-1">{(['IN', 'OUT'] as const).map(direction => <button key={direction} type="button" onClick={() => setForm({ ...form, direction })}
          className={`rounded-md px-3 py-1.5 text-sm font-semibold ${form.direction === direction ? (direction === 'IN' ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white') : 'text-slate-600'}`}>{direction === 'IN' ? t('Entrée') : t('Dépense')}</button>)}</div>
      </div>
      <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6" onSubmit={event => { event.preventDefault(); void run(async () => {
        await apeApi.createEntry({ ...form, amount: Number(form.amount) }); setForm(blank(form.direction));
      }, form.direction === 'IN' ? t('Entrée enregistrée.') : t('Dépense enregistrée.')); }}>
        <label className="text-sm font-medium text-slate-700 lg:col-span-3">{t('Libellé')}
          <input required maxLength={200} value={form.label} onChange={event => setForm({ ...form, label: event.target.value })} className={`${input} mt-1`} placeholder={form.direction === 'IN' ? t('Reversement de la ligne APE par l’école, don…') : t('Achat, prestation…')}/>
        </label>
        <label className="text-sm font-medium text-slate-700">{t('Montant (F CFA)')}<input required type="number" min={1} step={1} value={form.amount} onChange={event => setForm({ ...form, amount: event.target.value })} className={`${input} mt-1`}/></label>
        <label className="text-sm font-medium text-slate-700">{t('Date')}<input required type="date" max={today()} value={form.date} onChange={event => setForm({ ...form, date: event.target.value })} className={`${input} mt-1`}/></label>
        <label className="text-sm font-medium text-slate-700">{t('Mode de paiement')}<select value={form.paymentMethod} onChange={event => setForm({ ...form, paymentMethod: event.target.value })} className={`${input} mt-1`}>
          {Object.entries(methods).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
        </select></label>
        <input maxLength={300} value={form.note} onChange={event => setForm({ ...form, note: event.target.value })} placeholder={t('Note (facultatif)')} className={`${input} sm:col-span-2 lg:col-span-5`}/>
        {form.direction === 'IN' && !form.label && <button type="button" onClick={() => setForm({ ...form, label: t('Reversement de la ligne APE des factures par l’école') })} className={`${ghost} sm:col-span-2 lg:col-span-6 justify-start text-xs`}>{t('Reversement de la ligne APE des factures par l’école')}</button>}
        <button disabled={busy} className={`${primary} lg:col-start-6`}><Plus className="h-4 w-4"/>{t('Enregistrer')}</button>
      </form>
    </section>}
    <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-slate-800">{t('Journal de la caisse')}</h3>
        <select value={filter} onChange={event => setFilter(event.target.value as 'ALL' | 'IN' | 'OUT')} className={`${input} w-auto`} aria-label={t('Filtrer')}>
          <option value="ALL">{t('Toutes les opérations')}</option><option value="IN">{t('Entrées')}</option><option value="OUT">{t('Dépenses')}</option>
        </select>
      </div>
      <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm">
        <thead className="text-xs uppercase text-slate-500"><tr><th className="py-2">{t('Date')}</th><th>{t('N°')}</th><th>{t('Libellé')}</th><th>{t('Mode')}</th><th className="text-right">{t('Montant')}</th><th>{t('Saisi par')}</th>{canWrite && <th/>}</tr></thead>
        <tbody className="divide-y divide-slate-100">{entries.map((entry: any) => <tr key={entry.id} className={entry.cancelledAt ? 'text-slate-400' : ''}>
          <td className="py-2">{dayText(entry.date)}</td>
          <td className="font-mono text-xs">{entry.number}</td>
          <td><span className={entry.cancelledAt ? 'line-through' : 'text-slate-800'}>{entry.label}</span>{entry.note && <span className="block text-xs text-slate-500">{entry.note}</span>}
            {entry.cancelledAt && <span className="block text-xs text-rose-700">{t('Annulée le {0} par {1} : {2}', [dayText(entry.cancelledAt), entry.cancelledByName || '—', entry.cancellationReason || ''])}</span>}</td>
          <td>{t(methods[entry.paymentMethod] || entry.paymentMethod)}</td>
          <td className={`text-right font-semibold ${entry.cancelledAt ? 'line-through' : entry.direction === 'IN' ? 'text-emerald-700' : 'text-rose-700'}`}>{entry.direction === 'IN' ? '+' : '−'}{money(entry.amount)}</td>
          <td className="text-xs">{entry.actorName}</td>
          {canWrite && <td className="text-right">{!entry.cancelledAt && <button type="button" title={t('Annuler cette opération')} onClick={() => cancel(entry)} className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Undo2 className="h-4 w-4"/></button>}</td>}
        </tr>)}</tbody>
      </table>{data && !entries.length && <p className="p-6 text-center text-sm text-slate-500">{t('Aucune opération.')}</p>}</div>
      <p className="mt-3 text-xs text-slate-500">{t('Une erreur se corrige par une annulation motivée : la ligne reste visible, barrée, et ne compte plus dans le solde.')}</p>
    </section>
  </div>;
}
