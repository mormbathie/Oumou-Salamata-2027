import { useCallback, useEffect, useState } from 'react';
import { t } from '../i18n/index';
import { apeApi } from '../services/api';
import { useLiveReload } from '../live/LiveContext';
import { HistoryHeader, LoadMore, byDay, dayTitle, readHidden, saveHidden } from '../components/home/HistoryKit';
import { TransactionDetail, francs, methodLabel } from '../components/home/TransactionDetail';

const STEP = 30;
const signed = (entry: any) => entry.cancelledAt ? 0 : entry.direction === 'OUT' ? -entry.amount : entry.amount;

/** The association's cash book, newest first, by day: entries in green, expenses in red. */
export function ApeHistoryPage() {
  const [entries, setEntries] = useState<any[]>([]), [shown, setShown] = useState(STEP), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [hidden, setHidden] = useState(readHidden), [open, setOpen] = useState<any>(null);
  const load = useCallback(async () => {
    try { const data = await apeApi.summary(); setEntries(data.entries || []); setError(''); }
    catch (e: any) { setError(e?.response?.data?.message || t('Chargement impossible.')); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLiveReload(load, ['ape']);

  const toggle = () => setHidden(value => { saveHidden(!value); return !value; });
  const money = (value: number) => hidden ? '•••••' : `${value < 0 ? '−' : ''}${francs(Math.abs(value))}`;
  const visible = entries.slice(0, shown);

  return (
    <div className="mx-auto max-w-2xl pb-24">
      <HistoryHeader title="Historique APE" hidden={hidden} onToggle={toggle} />
      {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {byDay(visible, entry => entry.date).map(group => (
        <section key={group.day} className="mt-4">
          <div className="mb-2 flex items-baseline justify-between px-1">
            <h2 className="text-sm font-bold text-slate-700">{dayTitle(group.day)}</h2>
            <span className="text-sm font-semibold text-slate-500">{money(group.rows.reduce((sum, row) => sum + signed(row), 0))}</span>
          </div>
          <ul className="divide-y divide-slate-100 rounded-2xl bg-white px-4">
            {group.rows.map(entry => { const out = entry.direction === 'OUT'; return (
              <li key={entry.id}>
                <button type="button" onClick={() => setOpen(entry)} className="flex w-full items-start justify-between gap-3 py-3 text-start active:bg-slate-50">
                  <span className="min-w-0">
                    <span className={`block truncate text-[15px] font-semibold ${entry.cancelledAt ? 'text-slate-400 line-through' : out ? 'text-rose-700' : 'text-emerald-900'}`}>{entry.label}</span>
                    <span className="block truncate text-xs text-slate-500">{t(out ? 'Dépense' : 'Entrée')} · {methodLabel(entry.paymentMethod)} · {entry.number}</span>
                    {entry.cancelledAt && <span className="mt-1 inline-block rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">{t('Annulé')}</span>}
                  </span>
                  <span className={`shrink-0 text-[15px] font-bold ${entry.cancelledAt ? 'text-slate-400 line-through' : out ? 'text-rose-600' : 'text-emerald-700'}`}>{hidden ? '•••' : `${out ? '−' : '+'}${francs(entry.amount)}`}</span>
                </button>
              </li>
            ); })}
          </ul>
        </section>
      ))}
      {!loading && !error && entries.length === 0 && <p className="py-10 text-center text-sm text-slate-400">{t('Aucune opération enregistrée.')}</p>}
      {entries.length > 0 && <LoadMore more={() => setShown(value => value + STEP)} hasMore={shown < entries.length} loading={false} end="C’est le début de l’historique." />}
      {open && <TransactionDetail transaction={{ kind: 'ape', entry: open }} onClose={() => setOpen(null)} />}
    </div>
  );
}
