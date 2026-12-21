import { useState } from 'react';
import { ArrowRight, CalendarPlus, CheckCircle2, Loader2, Repeat, X } from 'lucide-react';
import { t, translateMessage } from '../i18n';
import { financesApi, studentsApi } from '../services/api';

const money = (value: number) => `${Number(value || 0).toLocaleString('fr-FR')} F`;
const currentMonth = () => new Date().toISOString().slice(0, 7);
const errorText = (e: any, fallback: string) => e?.response?.data?.message ? translateMessage(e.response.data.message) : t(fallback);

const REASONS: Record<string, string> = {
  ALREADY_INVOICED: 'Déjà facturée', INCLUDED_IN_REGISTRATION: 'Incluse dans l’inscription', EXEMPT: 'Exonérée (réduction)', INELIGIBLE: 'Pas encore inscrit ce mois-là',
  DUPLICATE_REVIEW: 'Deux mensualités pour ce mois : à vérifier', UNKNOWN_BILLING_MONTH: 'Une ancienne mensualité sans mois : à confirmer dans Finances',
  UNKNOWN_INCLUDED_MONTH: 'Mois inclus dans l’inscription à confirmer', INVALID_TARIFF: 'Tarif de la classe à vérifier',
};
const ACTIONS: Record<string, [string, string]> = {
  UPDATE: ['Nouveau tarif', 'bg-emerald-100 text-emerald-800'], SAME: ['Inchangée', 'bg-slate-100 text-slate-600'],
  KEEP_PAID: ['Déjà payée : inchangée', 'bg-sky-100 text-sky-800'], KEEP_OVERPAID: ['Déjà payée au-delà : inchangée', 'bg-amber-100 text-amber-800'],
};

/**
 * In the pupil's file, beside the invoices: move the pupil to another class (the open monthly invoices follow the new
 * tariff, the next ones are generated at it), and generate the monthly invoices the automatic run missed.
 */
export function StudentBillingTools({ student, classes, canManage, onChanged }: { student: any; classes: any[]; canManage: boolean; onChanged: () => void }) {
  const [panel, setPanel] = useState<'' | 'class' | 'missing'>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [classroomId, setClassroomId] = useState('');
  const [fromMonth, setFromMonth] = useState(currentMonth());
  const [preview, setPreview] = useState<any>(null);
  const [adjustRegistration, setAdjustRegistration] = useState(false);
  const [missing, setMissing] = useState<any>(null);
  const [months, setMonths] = useState<string[]>([]);
  const [dateEdit, setDateEdit] = useState<{ date: string; reason: string } | null>(null);

  const enrollment = student.enrollments?.[0];
  const options = classes.filter(c => c.id !== enrollment?.classroomId && (!enrollment?.academicYearId || !c.academicYearId || c.academicYearId === enrollment.academicYearId));

  const loadMissing = async () => {
    setMissing(null); setBusy(true);
    try { const data = await financesApi.missingTuition(student.id); setMissing(data); setMonths(data.create.map((row: any) => row.month)); }
    catch (e) { setError(errorText(e, 'Chargement impossible.')); }
    finally { setBusy(false); }
  };
  const open = async (next: '' | 'class' | 'missing') => {
    setPanel(next); setError(''); setDone(''); setPreview(null); setDateEdit(null);
    if (next === 'missing') await loadMissing();
  };
  const saveDate = async () => {
    if (!dateEdit) return;
    setBusy(true); setError('');
    try { await studentsApi.setEnrollmentDate(student.id, dateEdit); setDateEdit(null); setBusy(false); await loadMissing(); onChanged(); }
    catch (e) { setError(errorText(e, 'Enregistrement impossible.')); setBusy(false); }
  };

  const changeClass = async (confirm: boolean) => {
    setBusy(true); setError(''); setDone('');
    try {
      const result = await studentsApi.changeClass(student.id, { classroomId, fromMonth, preview: !confirm, adjustRegistration: confirm && adjustRegistration });
      if (confirm) { setPreview(null); setPanel(''); setDone(result.message); onChanged(); } else { setPreview(result); setAdjustRegistration(Boolean(result.registration?.possible)); }
    } catch (e) { setError(errorText(e, 'Changement impossible.')); }
    finally { setBusy(false); }
  };

  const generate = async () => {
    setBusy(true); setError(''); setDone('');
    try { const result = await financesApi.generateMissingTuition(student.id, months); setPanel(''); setDone(result.message); onChanged(); }
    catch (e) { setError(errorText(e, 'Génération impossible.')); }
    finally { setBusy(false); }
  };

  const tab = (key: 'class' | 'missing', icon: React.ReactNode, label: string) => <button type="button" onClick={() => void open(panel === key ? '' : key)}
    className={`inline-flex min-h-10 items-center gap-2 rounded-xl border px-3 text-xs font-semibold ${panel === key ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>{icon}{t(label)}</button>;

  return <div className="mb-3 space-y-3" data-live-pause="">
    <div className="flex flex-wrap gap-2">
      {canManage && enrollment && tab('class', <Repeat className="h-4 w-4" />, 'Changer de classe')}
      {enrollment && tab('missing', <CalendarPlus className="h-4 w-4" />, 'Mensualités manquantes')}
    </div>
    {done && <p role="status" className="flex gap-2 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800"><CheckCircle2 className="h-4 w-4 shrink-0" />{translateMessage(done)}</p>}

    {panel === 'class' && <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs">
      <div className="flex items-start justify-between gap-2"><div><p className="text-sm font-bold text-slate-800">{t('Changer de classe')}</p><p className="mt-0.5 text-slate-500">{t('Les mensualités non payées à partir du mois choisi passent au tarif de la nouvelle classe. Les mois d’avant et les mois déjà payés ne changent pas ; les prochaines mensualités seront générées au nouveau tarif.')}</p></div><button type="button" onClick={() => setPanel('')} aria-label={t('Close')} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="font-medium text-slate-700">{t('Nouvelle classe')}<select value={classroomId} onChange={e => { setClassroomId(e.target.value); setPreview(null); }} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm"><option value="">{t('Choisir…')}</option>{options.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className="font-medium text-slate-700">{t('Nouveau tarif à partir de')}<input type="month" value={fromMonth} onChange={e => { setFromMonth(e.target.value); setPreview(null); }} className="mt-1 w-full rounded-lg border border-slate-300 p-2.5 text-sm" /></label>
      </div>
      {preview && <div className="mt-4 space-y-3">
        <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 p-3 text-sm"><span><b>{preview.from.name}</b> · {money(preview.from.monthlyTuition)}{t('/mois')}</span><ArrowRight className="h-4 w-4 text-emerald-700" /><span><b className="text-emerald-800">{preview.to.name}</b> · {money(preview.to.monthlyTuition)}{t('/mois')}</span></div>
        {!preview.lines.length ? <p className="text-slate-500">{t('Aucune mensualité à partir de {0} : les prochaines seront générées au nouveau tarif.', [preview.fromMonthLabel])}</p>
          : <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100">{preview.lines.map((line: any) => <li key={line.invoiceId} className="flex flex-wrap items-center justify-between gap-2 p-2.5">
            <span className="font-semibold capitalize text-slate-800">{line.label}</span>
            <span className="flex items-center gap-2">{line.action === 'UPDATE' ? <><s className="text-slate-400">{money(line.previousAmount)}</s><b>{money(line.amount)}</b></> : <b>{money(line.previousAmount)}</b>}<span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${ACTIONS[line.action][1]}`}>{t(ACTIONS[line.action][0])}</span></span>
          </li>)}</ul>}
        {preview.registration && <label className={`flex items-start gap-2 rounded-xl border p-3 ${preview.registration.possible ? 'cursor-pointer border-amber-200 bg-amber-50' : 'border-slate-200 bg-slate-50 opacity-70'}`}>
          <input type="checkbox" disabled={!preview.registration.possible} checked={adjustRegistration} onChange={e => setAdjustRegistration(e.target.checked)} className="mt-0.5 h-4 w-4 accent-emerald-700" />
          <span><b className="text-slate-800">{t('Ajuster l’inscription au tarif de la nouvelle classe')}</b><span className="block text-slate-600">{money(preview.registration.previousAmount)} → <b>{money(preview.registration.amount)}</b> ({preview.registration.delta > 0 ? '+' : ''}{money(preview.registration.delta)}) · {t('déjà payé')} {money(preview.registration.paidAmount)}{preview.registration.amount > preview.registration.paidAmount ? ` · ${t('reste à encaisser')} ${money(preview.registration.amount - preview.registration.paidAmount)}` : ''}</span></span>
        </label>}
        {preview.updateCount > 0 && <p className="text-slate-600">{t('{0} mensualité(s) mise(s) à jour, différence : {1}.', [preview.updateCount, `${preview.difference > 0 ? '+' : ''}${money(preview.difference)}`])}</p>}
      </div>}
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {!preview ? <button type="button" disabled={!classroomId || !fromMonth || busy} onClick={() => void changeClass(false)} className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-emerald-700 px-4 font-semibold text-emerald-800 disabled:opacity-50">{busy && <Loader2 className="h-4 w-4 animate-spin" />}{t('Voir l’aperçu')}</button>
          : <button type="button" disabled={busy} onClick={() => void changeClass(true)} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{busy && <Loader2 className="h-4 w-4 animate-spin" />}{t('Confirmer le changement')}</button>}
      </div>
    </div>}

    {panel === 'missing' && <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs">
      <div className="flex items-start justify-between gap-2"><div><p className="text-sm font-bold text-slate-800">{t('Mensualités manquantes')}</p><p className="mt-0.5 text-slate-500">{t('Les mois passés et le mois en cours que la génération automatique n’a pas facturés (par exemple un élève inscrit après le passage du mois). Les montants suivent la classe, les options et la réduction de l’élève.')}</p></div><button type="button" onClick={() => setPanel('')} aria-label={t('Close')} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button></div>
      {busy && !missing && <p className="mt-3 flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" />{t('Chargement…')}</p>}
      {missing && <div className="mt-3 space-y-3">
        <div className="rounded-xl bg-slate-50 p-3">
          {!dateEdit ? <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-slate-700">{t('Entré(e) à l’école le')} <b>{missing.enrollmentDate ? new Date(missing.enrollmentDate).toLocaleDateString('fr-FR', { timeZone: 'UTC' }) : '—'}</b> · {t('facturé à partir de ce mois')}</span>
            {canManage && <button type="button" onClick={() => setDateEdit({ date: String(missing.enrollmentDate || '').slice(0, 10), reason: '' })} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50">{t('Corriger')}</button>}</div>
          : <div className="grid gap-2 sm:grid-cols-[auto_1fr_auto] sm:items-end">
            <label className="font-medium text-slate-700">{t('Date d’entrée réelle')}<input type="date" value={dateEdit.date} onChange={e => setDateEdit({ ...dateEdit, date: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm" /></label>
            <label className="font-medium text-slate-700">{t('Motif')}<input value={dateEdit.reason} maxLength={500} placeholder={t('Ex. : présent depuis novembre, saisi en décembre')} onChange={e => setDateEdit({ ...dateEdit, reason: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-300 p-2 text-sm" /></label>
            <span className="flex gap-2"><button type="button" onClick={() => setDateEdit(null)} className="min-h-9 rounded-lg border border-slate-300 bg-white px-3 font-semibold text-slate-600">{t('Cancel')}</button><button type="button" disabled={busy || !dateEdit.date || dateEdit.reason.trim().length < 5} onClick={() => void saveDate()} className="min-h-9 rounded-lg bg-emerald-700 px-3 font-semibold text-white disabled:opacity-50">{t('Enregistrer')}</button></span>
          </div>}
        </div>
        {!missing.create.length ? <p className="flex gap-2 rounded-xl bg-emerald-50 p-3 text-emerald-800"><CheckCircle2 className="h-4 w-4 shrink-0" />{t('Aucune mensualité manquante : tous les mois jusqu’à aujourd’hui sont facturés.')}</p>
          : <ul className="divide-y divide-slate-100 rounded-xl border border-slate-100">{missing.create.map((row: any) => <li key={row.month}><label className="flex cursor-pointer items-center justify-between gap-2 p-2.5">
            <span className="flex items-center gap-2"><input type="checkbox" disabled={!canManage} checked={months.includes(row.month)} onChange={e => setMonths(e.target.checked ? [...months, row.month] : months.filter(m => m !== row.month))} className="h-4 w-4 accent-emerald-700" /><span className="font-semibold capitalize text-slate-800">{row.label}</span></span>
            <span className="text-right"><b>{money(row.amount)}</b>{row.discountAmount > 0 && <span className="block text-[10px] text-slate-500">{t('réduction')} −{money(row.discountAmount)}</span>}</span>
          </label></li>)}</ul>}
        {[...missing.blocked, ...missing.skipped.filter((row: any) => row.reason === 'EXEMPT')].length > 0 && <ul className="space-y-1 text-slate-600">{[...missing.blocked, ...missing.skipped.filter((row: any) => row.reason === 'EXEMPT')].map((row: any) => <li key={row.month} className="flex gap-2"><span className="font-semibold capitalize">{row.label}</span>· {t(REASONS[row.reason] || row.reason)}</li>)}</ul>}
        {missing.create.length > 0 && !canManage && <p className="text-slate-500">{t('Seuls l’administrateur et le directeur peuvent générer ces mensualités.')}</p>}
      </div>}
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p>}
      {canManage && missing?.create.length > 0 && <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
        <span className="text-slate-600">{t('Total')} : <b>{money(missing.create.filter((row: any) => months.includes(row.month)).reduce((sum: number, row: any) => sum + row.amount, 0))}</b></span>
        <button type="button" disabled={!months.length || busy} onClick={() => void generate()} className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-emerald-700 px-4 font-semibold text-white disabled:opacity-50">{busy && <Loader2 className="h-4 w-4 animate-spin" />}{t('Générer {0} mensualité(s)', [months.length])}</button>
      </div>}
    </div>}
  </div>;
}
