import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '../i18n/index';
import { financesApi } from '../services/api';
import { useLiveReload } from '../live/LiveContext';
import { HistoryHeader, LoadMore, byDay, dakarTime, dayTitle, readHidden, saveHidden } from '../components/home/HistoryKit';
import { TransactionDetail, francs, methodLabel, pupilName } from '../components/home/TransactionDetail';

const PAGE = 30;
/** What a payment brings in: nothing once cancelled, refunds taken off. */
const net = (payment: any) => payment.cancelledAt ? 0 : Number(payment.amount) - Number(payment.refunded || 0);

/** Every payment of the school, newest first, by day, like a statement. */
export function PaymentsHistoryPage() {
  const [items, setItems] = useState<any[]>([]), [nextSkip, setNextSkip] = useState<number | null>(0), [loading, setLoading] = useState(false), [error, setError] = useState('');
  const [hidden, setHidden] = useState(readHidden), [open, setOpen] = useState<any>(null);
  const busy = useRef(false), count = useRef(0);
  count.current = items.length;

  const more = useCallback(async () => {
    if (busy.current || nextSkip === null) return;
    busy.current = true; setLoading(true); setError('');
    try {
      const page = await financesApi.paymentHistory(nextSkip, PAGE);
      setItems(previous => { const seen = new Set(previous.map(item => item.id)); return [...previous, ...page.items.filter((item: any) => !seen.has(item.id))]; });
      setNextSkip(page.nextSkip);
    } catch (e: any) { setError(e?.response?.data?.message || t('Chargement impossible.')); }
    finally { busy.current = false; setLoading(false); }
  }, [nextSkip]);

  useEffect(() => { if (nextSkip === 0 && !items.length) void more(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Someone recorded or cancelled a payment: reload the first rows already shown and merge them in.
  useLiveReload(async () => {
    const take = Math.min(100, Math.max(PAGE, count.current));
    const page = await financesApi.paymentHistory(0, take);
    setItems(previous => {
      const fresh = new Map(page.items.map((item: any) => [item.id, item]));
      const kept = previous.filter(item => !fresh.has(item.id));
      return [...page.items, ...kept.filter(item => new Date(item.paymentDate) <= new Date(page.items[page.items.length - 1]?.paymentDate || 0))];
    });
  }, ['finances', 'payments', 'refunds']);

  const toggle = () => setHidden(value => { saveHidden(!value); return !value; });
  const money = (value: number) => hidden ? '•••••' : francs(value);

  return (
    <div className="mx-auto max-w-2xl pb-24">
      <HistoryHeader title="Historique des paiements" hidden={hidden} onToggle={toggle} />
      {error && <p role="alert" className="mt-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {byDay(items, item => item.paymentDate).map(group => (
        <section key={group.day} className="mt-4">
          <div className="mb-2 flex items-baseline justify-between px-1">
            <h2 className="text-sm font-bold text-slate-700">{dayTitle(group.day)}</h2>
            <span className="text-sm font-semibold text-slate-500">{money(group.rows.reduce((sum, row) => sum + net(row), 0))}</span>
          </div>
          <ul className="divide-y divide-slate-100 rounded-2xl bg-white px-4">
            {group.rows.map(payment => (
              <li key={payment.id}>
                <button type="button" onClick={() => setOpen(payment)} className="flex w-full items-start justify-between gap-3 py-3 text-start active:bg-slate-50">
                  <span className="min-w-0">
                    <span className={`block truncate text-[15px] font-semibold ${payment.cancelledAt ? 'text-slate-400 line-through' : 'text-emerald-900'}`}>{pupilName(payment)}</span>
                    <span className="block truncate text-xs text-slate-500">{dakarTime(payment.paymentDate)} · {methodLabel(payment.paymentMethod)} · {payment.invoice?.title}</span>
                    {(payment.cancelledAt || payment.refunded > 0) && <span className="mt-1 flex flex-wrap gap-1">
                      {payment.cancelledAt && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700">{t('Annulé')}</span>}
                      {payment.refunded > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-700">{t('Remboursé')} : {money(payment.refunded)}</span>}
                    </span>}
                  </span>
                  <span className={`shrink-0 text-[15px] font-bold ${payment.cancelledAt ? 'text-slate-400 line-through' : 'text-emerald-700'}`}>{hidden ? '•••' : `+${francs(payment.amount)}`}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {!loading && !error && items.length === 0 && <p className="py-10 text-center text-sm text-slate-400">{t('Aucun paiement enregistré.')}</p>}
      {(items.length > 0 || loading) && <LoadMore more={() => void more()} hasMore={nextSkip !== null} loading={loading} end="C’est le début de l’historique." />}
      {open && <TransactionDetail transaction={{ kind: 'payment', payment: open }} onClose={() => setOpen(null)} />}
    </div>
  );
}
