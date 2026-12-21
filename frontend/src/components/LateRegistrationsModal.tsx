import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Loader2, X } from 'lucide-react';
import { t, translateMessage } from '../i18n';
import { studentsApi } from '../services/api';

const money = (value: number) => `${Number(value || 0).toLocaleString('fr-FR')} F`;
const day = (value: string | Date) => new Date(value).toLocaleDateString('fr-FR', { timeZone: 'UTC' });
const monthName = (month: string | null) => month ? new Date(`${month}-15T12:00:00Z`).toLocaleDateString('fr-FR', { month: 'short', timeZone: 'UTC' }) : '?';
const errorText = (e: any, fallback: string) => e?.response?.data?.message ? translateMessage(e.response.data.message) : t(fallback);
/** First day of last month: the usual answer ("he has been here since November"). */
const lastMonthStart = () => { const now = new Date(); return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 10); };

/**
 * Pupils typed into the application after they came: tick them, give the day they really came, and the months since
 * then are billed at once (preview first), exactly as the automatic monthly run would have billed them.
 */
export function LateRegistrationsModal({ canManage, onClose, onDone }: { canManage: boolean; onClose: () => void; onDone: () => void }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [date, setDate] = useState(lastMonthStart());
  const [reason, setReason] = useState('Présent à l’école avant sa saisie dans l’application');
  const [preview, setPreview] = useState<any>(null);
  const [done, setDone] = useState('');

  const load = () => studentsApi.lateRegistrations().then(setData).catch(e => setError(errorText(e, 'Chargement impossible.')));
  useEffect(() => { void load(); }, []);
  // Only pupils recorded after the chosen day can be moved back to it.
  const eligible = useMemo(() => (data?.rows || []).filter((row: any) => new Date(row.enrollmentDate) > new Date(`${date}T00:00:00Z`)), [data, date]);
  const chosen = selected.filter(id => eligible.some((row: any) => row.studentId === id));

  const run = async (confirm: boolean) => {
    setBusy(true); setError(''); setDone('');
    try {
      const result = await studentsApi.fixLateRegistrations({ items: chosen.map(studentId => ({ studentId, date })), reason, preview: !confirm });
      if (confirm) { setPreview(null); setSelected([]); setDone(result.message); await load(); onDone(); } else setPreview(result);
    } catch (e) { setError(errorText(e, 'Correction impossible.')); }
    finally { setBusy(false); }
  };

  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" data-live-pause="">
    <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-t-2xl bg-white sm:rounded-2xl">
      <div className="flex items-start justify-between gap-3 border-b border-slate-100 p-4 sm:p-5">
        <div><h3 className="font-bold text-slate-900">{t('Élèves saisis en retard')}</h3><p className="mt-1 text-xs text-slate-500">{t('Un élève présent avant sa saisie dans l’application n’a pas les mensualités des mois d’avant. Cochez-le, indiquez depuis quand il est là : sa date d’entrée est corrigée et ses mensualités manquantes sont créées, comme la génération automatique l’aurait fait.')}</p></div>
        <button type="button" onClick={onClose} aria-label={t('Close')} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
      </div>
      <div className="flex-1 space-y-4 overflow-auto p-4 text-xs sm:p-5">
        {done && <p role="status" className="flex gap-2 rounded-xl bg-emerald-50 p-3 text-emerald-800"><CheckCircle2 className="h-4 w-4 shrink-0" />{translateMessage(done)}</p>}
        {canManage && <div className="grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-[auto_1fr]">
          <label className="font-medium text-slate-700">{t('Présent à l’école depuis le')}<input type="date" value={date} onChange={e => { setDate(e.target.value); setPreview(null); }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm" /></label>
          <label className="font-medium text-slate-700">{t('Motif')}<input value={reason} maxLength={500} onChange={e => { setReason(e.target.value); setPreview(null); }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm" /></label>
        </div>}
        {!data ? <p className="flex items-center gap-2 text-slate-500">{error || <><Loader2 className="h-4 w-4 animate-spin" />{t('Chargement…')}</>}</p>
          : !eligible.length ? <p className="text-slate-500">{t('Aucun élève enregistré après cette date.')}</p>
          : <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100">
            {canManage && <li className="flex items-center gap-2 bg-slate-50 p-2.5 font-semibold text-slate-600"><input type="checkbox" checked={chosen.length === eligible.length} onChange={e => { setSelected(e.target.checked ? eligible.map((row: any) => row.studentId) : []); setPreview(null); }} className="h-4 w-4 accent-emerald-700" />{t('Tout cocher')} ({eligible.length})</li>}
            {eligible.map((row: any) => <li key={row.studentId}><label className="flex cursor-pointer flex-wrap items-center justify-between gap-2 p-2.5">
              <span className="flex items-center gap-2">{canManage && <input type="checkbox" checked={selected.includes(row.studentId)} onChange={e => { setSelected(e.target.checked ? [...selected, row.studentId] : selected.filter(id => id !== row.studentId)); setPreview(null); }} className="h-4 w-4 accent-emerald-700" />}
                <span><b className="text-slate-800">{row.name}</b><span className="block text-[11px] text-slate-500">{row.matricule} · {row.classroom}</span></span></span>
              <span className="text-right text-slate-600">{t('Entrée enregistrée le')} <b>{day(row.enrollmentDate)}</b><span className="block text-[11px]">{t('Mensualités')} : {row.months.length ? row.months.map((m: any) => monthName(m.month)).join(', ') : t('aucune')}</span></span>
            </label></li>)}
          </ul>}
        {preview && <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
          <p className="font-bold text-slate-800">{t('Aperçu : {0} mensualité(s) à créer, {1}', [preview.createdCount, money(preview.total)])}</p>
          <ul className="space-y-1">{preview.rows.map((row: any) => <li key={row.id} className="flex flex-wrap justify-between gap-2"><span><b>{row.name}</b> · {t('entrée')} {day(row.previous)} → {day(`${row.date}T00:00:00Z`)}</span>
            <span className="text-slate-700">{row.months.length ? row.months.map((m: any) => `${monthName(m.month)} ${money(m.amount)}`).join(' · ') : t('rien à créer')}{row.blocked.length > 0 && <span className="block text-amber-700">{t('À vérifier')} : {row.blocked.map((m: any) => monthName(m.month)).join(', ')}</span>}</span></li>)}</ul>
        </div>}
        {error && data && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p>}
      </div>
      {canManage && <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 p-4">
        <span className="mr-auto text-slate-500 text-xs">{t('{0} élève(s) coché(s)', [chosen.length])}</span>
        {!preview ? <button type="button" disabled={!chosen.length || !date || reason.trim().length < 5 || busy} onClick={() => void run(false)} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-emerald-700 px-4 text-sm font-semibold text-emerald-800 disabled:opacity-50">{busy && <Loader2 className="h-4 w-4 animate-spin" />}{t('Voir l’aperçu')}</button>
          : <button type="button" disabled={busy} onClick={() => void run(true)} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-emerald-700 px-4 text-sm font-semibold text-white disabled:opacity-50">{busy && <Loader2 className="h-4 w-4 animate-spin" />}{t('Corriger et créer les mensualités')}</button>}
      </div>}
    </div>
  </div>;
}
