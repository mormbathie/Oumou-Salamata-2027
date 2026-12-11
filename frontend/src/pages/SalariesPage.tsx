import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Ban, ChevronLeft, ChevronRight, FileUp, HandCoins, Pencil, Plus, TrendingUp, UserCheck, UserPlus, UserX, X } from 'lucide-react';
import { FUND_OPTIONS, monthlyReportApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { useLiveReload } from '../live/LiveContext';
import { locale, t, translateMessage } from '../i18n';

const money = (value: number) => `${new Intl.NumberFormat(locale()).format(Math.round(Number(value || 0))).replace(/[  ]/g, ' ')} F`;
const failure = (e: any, fallback: string) => e?.response?.data?.message ? translateMessage(String(e.response.data.message)) : t(fallback);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const shift = (month: string, delta: number) => { const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + delta, 15)).toISOString().slice(0, 7); };
const monthText = (month?: string | null) => month ? new Date(`${month}-15T12:00:00Z`).toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
/** 221771234567 → 77 123 45 67 (other countries stay in international form). */
const phoneText = (phone?: string | null) => !phone ? '' : /^2217\d{8}$/.test(phone) ? phone.slice(3).replace(/(\d{2})(\d{3})(\d{2})(\d{2})/, '$1 $2 $3 $4') : '+' + phone;
const fundName = (key: string) => t(FUND_OPTIONS.find(fund => fund.key === key)?.label || key);
const input = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition disabled:opacity-50';
const card = 'rounded-2xl border border-slate-200 bg-white p-4 shadow-sm';
const METHODS: Record<string, string> = { CASH: 'Espèces', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', BANK: 'Virement / banque', CHECK: 'Chèque', OTHER: 'Autre' };

/**
 * Staff and salaries: everyone the school pays (with or without an account), the pot that pays them, the
 * month's payroll and each payment, which also writes its line in the cash book.
 */
export function SalariesPage() {
  const { hasRole } = useAuth();
  const manager = hasRole(['ADMIN', 'DIRECTEUR']);
  const [month, setMonth] = useState(today().slice(0, 7));
  const [payroll, setPayroll] = useState<any>(null);
  const [employees, setEmployees] = useState<any[]>([]);
  const [paying, setPaying] = useState<any>(null);
  const [editing, setEditing] = useState<any>(null);
  const [raising, setRaising] = useState<any>(null);
  const [showLeft, setShowLeft] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = async () => {
    try { const [p, e] = await Promise.all([monthlyReportApi.payroll(month), monthlyReportApi.employees()]); setPayroll(p); setEmployees(e); }
    catch (e) { setError(failure(e, 'Impossible de charger les salaires.')); }
  };
  useEffect(() => { void load(); }, [month]);
  useLiveReload(() => load(), ['monthly-report']);
  const done = async (message: string) => { setNotice(message); setError(''); await load(); };
  const cancel = async (payment: any) => {
    const reason = window.prompt(t('Motif de l’annulation du paiement {0} (la ligne du cahier de caisse sera annulée aussi) :', [payment.number]));
    if (reason === null) return;
    try { await monthlyReportApi.cancelSalary(payment.id, reason); await done(t('Paiement annulé.')); } catch (e) { setError(failure(e, 'Annulation impossible.')); }
  };
  const visible = employees.filter(employee => showLeft || employee.active);

  return <div className="mx-auto max-w-6xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900"><HandCoins className="h-6 w-6 text-emerald-700"/>{t('Salaires')}</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-500">{t('Tout le personnel payé par l’école, avec ou sans compte dans l’application, et la caisse qui le paie. Chaque versement s’inscrit aussi dans le cahier de caisse ; le bilan du mois compte le salaire dû même s’il n’est pas encore entièrement versé.')}</p>
      </div>
      <div className="flex items-center gap-1">
        <button type="button" onClick={() => setMonth(shift(month, -1))} aria-label={t('Mois précédent')} className="rounded-lg border border-slate-200 bg-white p-2 hover:bg-slate-50"><ChevronLeft className="h-4 w-4"/></button>
        <input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} className={`${input} w-40`} aria-label={t('Mois')}/>
        <button type="button" onClick={() => setMonth(shift(month, 1))} aria-label={t('Mois suivant')} className="rounded-lg border border-slate-200 bg-white p-2 hover:bg-slate-50"><ChevronRight className="h-4 w-4"/></button>
      </div>
    </header>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}

    {payroll && <section className="grid gap-3 sm:grid-cols-3">
      {([['Salaires dus', payroll.totals.due, 'text-slate-900'], ['Déjà versés', payroll.totals.paid, 'text-emerald-700'], ['Reste à verser', payroll.totals.remaining, payroll.totals.remaining ? 'text-amber-700' : 'text-slate-400']] as [string, number, string][]).map(([label, value, color]) =>
        <div key={label} className={card}><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t(label)} — <span className="capitalize">{monthText(month)}</span></p><p className={`mt-1 text-xl font-bold tabular-nums ${color}`}>{money(value)}</p></div>)}
    </section>}

    {payroll && <section className={card}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold text-slate-900">{t('Paie de {0}', [monthText(month)])}</h3><Link to="/monthly-report" className="text-xs font-semibold text-emerald-700 hover:underline">{t('Voir le bilan du mois')}</Link></div>
      {!payroll.rows.length ? <p className="text-sm text-slate-500">{t('Personne à payer pour ce mois. Ajoutez le personnel ci-dessous.')}</p>
        : <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-sm tabular-nums">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-2 py-2 text-left">{t('Employé')}</th><th className="px-2 text-left">{t('Caisse')}</th><th className="px-2 text-right">{t('Dû')}</th><th className="px-2 text-right">{t('Versé')}</th><th className="px-2 text-right">{t('Reste')}</th><th className="px-2 text-left">{t('Versements')}</th><th/></tr></thead>
          <tbody className="divide-y divide-slate-100">{payroll.rows.map((row: any) => <tr key={row.employeeId} className="align-top">
            <td className="px-2 py-2"><span className="font-semibold text-slate-800">{row.name}</span><span className="block text-xs text-slate-500">{row.job}</span></td>
            <td className="px-2 py-2 text-xs">{fundName(row.fundKey)}</td>
            <td className="px-2 py-2 text-right">{money(row.due)}</td><td className="px-2 py-2 text-right text-emerald-700">{money(row.paid)}</td>
            <td className={`px-2 py-2 text-right font-semibold ${row.remaining ? 'text-amber-700' : 'text-slate-400'}`}>{row.remaining ? money(row.remaining) : t('Payé')}</td>
            <td className="px-2 py-2 text-xs">{row.payments.map((payment: any) => <span key={payment.id} className={`mb-1 mr-1 inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 ${payment.cancelledAt ? 'bg-slate-100 text-slate-400 line-through' : 'bg-emerald-50 text-emerald-800'}`} title={payment.cancelledAt ? `${t('Annulé')} : ${payment.cancellationReason}` : `${payment.number} · ${t(METHODS[payment.paymentMethod] || payment.paymentMethod)}${payment.note ? ' · ' + payment.note : ''}`}>
              {new Date(payment.paidOn).toLocaleDateString(locale(), { timeZone: 'UTC' })} : {money(payment.amount)}
              {manager && !payment.cancelledAt && <button type="button" onClick={() => void cancel(payment)} aria-label={t('Annuler ce paiement')} className="text-slate-400 hover:text-rose-600"><Ban className="h-3 w-3"/></button>}
            </span>)}</td>
            <td className="px-2 py-2 text-right"><button type="button" onClick={() => setPaying({ ...row, amount: String(row.remaining || ''), paidOn: today(), paymentMethod: 'CASH', note: '' })} className={`${button} bg-emerald-700 py-1.5 text-white hover:bg-emerald-800`}>{t('Payer')}</button></td>
          </tr>)}</tbody>
        </table></div>}
    </section>}

    <section className={card}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold text-slate-900">{t('Personnel')}</h3>
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={showLeft} onChange={e => setShowLeft(e.target.checked)}/>{t('Afficher les anciens employés')}</label>
          {manager && <button type="button" onClick={() => setImporting(true)} className={`${button} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}><FileUp className="h-4 w-4"/>{t('Importer une liste')}</button>}
          {manager && <button type="button" onClick={() => setEditing({ firstName: '', lastName: '', job: '', phone: '', fundKey: 'MENSUALITES', startMonth: month, amount: '', notes: '' })} className={`${button} bg-emerald-800 text-white hover:bg-emerald-900`}><UserPlus className="h-4 w-4"/>{t('Ajouter un employé')}</button>}
        </div>
      </div>
      {!visible.length ? <p className="text-sm text-slate-500">{t('Aucun employé enregistré.')}</p>
        : <ul className="divide-y divide-slate-100">{visible.map(employee => <li key={employee.id} className={`flex flex-wrap items-center gap-3 py-2.5 text-sm ${employee.active ? '' : 'opacity-60'}`}>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-slate-800">{employee.name} <span className="font-normal text-slate-500">· {employee.job}</span></p>
            <p className="text-xs text-slate-500">{t('Caisse : {0}', [fundName(employee.fundKey)])} · {t('depuis {0}', [monthText(employee.startMonth)])}{employee.endMonth ? ` · ${t('jusqu’à {0}', [monthText(employee.endMonth)])}` : ''}{employee.phone ? ` · ${phoneText(employee.phone)}` : ''}</p>
            {employee.rates.length > 1 && <p className="text-xs text-slate-400">{employee.rates.map((rate: any) => `${monthText(rate.fromMonth)} : ${money(rate.amount)}`).join(' · ')}</p>}
          </div>
          {employee.account ? <span title={t('Se connecte avec son numéro ({0})', [employee.account.username])} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700"><UserCheck className="h-3.5 w-3.5"/>{t('Compte')}</span>
            : <span title={t(employee.phone ? 'Aucun compte avec ce numéro : créez-le dans Utilisateurs avec ce numéro de téléphone.' : 'Ajoutez son numéro pour qu’il puisse se connecter avec.')} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-500"><UserX className="h-3.5 w-3.5"/>{t('Sans compte')}</span>}
          <span className={`font-bold tabular-nums ${employee.currentSalary ? 'text-slate-900' : 'text-amber-700'}`}>{employee.currentSalary ? money(employee.currentSalary) : t('Salaire à saisir')}</span>
          {manager && <>
            <button type="button" onClick={() => setRaising({ ...employee, fromMonth: shift(today().slice(0, 7), 1), amount: String(employee.currentSalary || ''), reason: '' })} title={t('Nouveau salaire')} className="rounded-lg p-1.5 text-slate-400 hover:bg-emerald-50 hover:text-emerald-700"><TrendingUp className="h-4 w-4"/></button>
            <button type="button" onClick={() => setEditing({ ...employee, phone: employee.phone || '', notes: employee.notes || '', endMonth: employee.endMonth || '' })} title={t('Modifier')} className="rounded-lg p-1.5 text-slate-400 hover:bg-amber-50 hover:text-amber-700"><Pencil className="h-4 w-4"/></button>
          </>}
        </li>)}</ul>}
    </section>

    {paying && <Modal title={t('Verser le salaire de {0}', [paying.name])} onClose={() => setPaying(null)}>
      <form className="space-y-3 text-sm" onSubmit={async event => {
        event.preventDefault();
        try { await monthlyReportApi.paySalary({ employeeId: paying.employeeId, month, amount: Number(paying.amount), paidOn: paying.paidOn, paymentMethod: paying.paymentMethod, note: paying.note || undefined }); setPaying(null); await done(t('Salaire versé et inscrit dans le cahier de caisse.')); }
        catch (e) { setError(failure(e, 'Paiement impossible.')); setPaying(null); }
      }}>
        <p className="rounded-lg bg-slate-50 p-2.5 text-slate-700">{t('Salaire de {0} : {1} dû, {2} déjà versé.', [monthText(month), money(paying.due), money(paying.paid)])}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="font-medium text-slate-700">{t('Montant (F CFA)')}<input required type="number" min={1} step={1} value={paying.amount} onChange={e => setPaying({ ...paying, amount: e.target.value })} className={`${input} mt-1`}/></label>
          <label className="font-medium text-slate-700">{t('Date du versement')}<input required type="date" max={today()} value={paying.paidOn} onChange={e => setPaying({ ...paying, paidOn: e.target.value })} className={`${input} mt-1`}/></label>
        </div>
        <label className="block font-medium text-slate-700">{t('Mode de paiement')}<select value={paying.paymentMethod} onChange={e => setPaying({ ...paying, paymentMethod: e.target.value })} className={`${input} mt-1`}>{Object.entries(METHODS).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
        <label className="block font-medium text-slate-700">{t('Note')}<input maxLength={200} value={paying.note} onChange={e => setPaying({ ...paying, note: e.target.value })} placeholder={t('Obligatoire pour une prime ou un rappel au-delà du salaire')} className={`${input} mt-1`}/></label>
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-3"><button type="button" onClick={() => setPaying(null)} className={`${button} border border-slate-200`}>{t('Annuler')}</button><button disabled={!(Number(paying.amount) > 0)} className={`${button} bg-emerald-700 text-white`}>{t('Enregistrer le versement')}</button></div>
      </form>
    </Modal>}

    {editing && <Modal title={editing.id ? t('Modifier {0}', [editing.name]) : t('Ajouter un employé')} onClose={() => setEditing(null)}>
      <form className="space-y-3 text-sm" onSubmit={async event => {
        event.preventDefault();
        try {
          if (editing.id) await monthlyReportApi.updateEmployee(editing.id, { firstName: editing.firstName, lastName: editing.lastName, job: editing.job, phone: editing.phone, fundKey: editing.fundKey, notes: editing.notes, endMonth: editing.endMonth || null });
          else await monthlyReportApi.createEmployee({ ...editing, amount: editing.amount ? Number(editing.amount) : undefined });
          setEditing(null); await done(t('Fiche enregistrée.'));
        } catch (e) { setError(failure(e, 'Enregistrement impossible.')); setEditing(null); }
      }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="font-medium text-slate-700">{t('Prénom')}<input required maxLength={80} value={editing.firstName} onChange={e => setEditing({ ...editing, firstName: e.target.value })} className={`${input} mt-1`}/></label>
          <label className="font-medium text-slate-700">{t('Nom')}<input required maxLength={80} value={editing.lastName} onChange={e => setEditing({ ...editing, lastName: e.target.value })} className={`${input} mt-1`}/></label>
          <label className="font-medium text-slate-700">{t('Fonction')}<input required maxLength={80} value={editing.job} onChange={e => setEditing({ ...editing, job: e.target.value })} placeholder={t('Enseignante CP, cuisinière, chauffeur…')} className={`${input} mt-1`}/></label>
          <label className="font-medium text-slate-700">{t('Téléphone')}<input maxLength={30} value={editing.phone} onChange={e => setEditing({ ...editing, phone: e.target.value })} className={`${input} mt-1`}/></label>
        </div>
        <label className="block font-medium text-slate-700">{t('Caisse qui paie ce salaire')}<select value={editing.fundKey} onChange={e => setEditing({ ...editing, fundKey: e.target.value })} className={`${input} mt-1`}>{FUND_OPTIONS.map(fund => <option key={fund.key} value={fund.key}>{t(fund.label)}</option>)}</select>
          <span className="mt-1 block text-xs font-normal text-slate-500">{t('Ex. enseignants → Mensualités ; cuisinières et surveillantes → Journée continue ; professeur de karaté → Karaté ; chauffeur → Transport ; oustaz du hifz → Hifz.')}</span></label>
        {editing.id ? <label className="block font-medium text-slate-700">{t('Dernier mois payé (départ)')}<input type="month" value={editing.endMonth} onChange={e => setEditing({ ...editing, endMonth: e.target.value })} className={`${input} mt-1`}/><span className="mt-1 block text-xs font-normal text-slate-500">{t('Laisser vide tant que la personne travaille à l’école.')}</span></label>
          : <div className="grid gap-3 sm:grid-cols-2">
            <label className="font-medium text-slate-700">{t('Premier mois payé')}<input required type="month" value={editing.startMonth} onChange={e => setEditing({ ...editing, startMonth: e.target.value })} className={`${input} mt-1`}/></label>
            <label className="font-medium text-slate-700">{t('Salaire mensuel (F CFA)')}<input type="number" min={1} step={1} value={editing.amount} onChange={e => setEditing({ ...editing, amount: e.target.value })} placeholder={t('À saisir plus tard')} className={`${input} mt-1`}/></label>
          </div>}
        <label className="block font-medium text-slate-700">{t('Note')}<input maxLength={300} value={editing.notes} onChange={e => setEditing({ ...editing, notes: e.target.value })} className={`${input} mt-1`}/></label>
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-3"><button type="button" onClick={() => setEditing(null)} className={`${button} border border-slate-200`}>{t('Annuler')}</button><button className={`${button} bg-emerald-800 text-white`}><Plus className="h-4 w-4"/>{t('Enregistrer')}</button></div>
      </form>
    </Modal>}

    {importing && <ImportModal month={month} onClose={() => setImporting(false)} onDone={async count => { setImporting(false); await done(t('{0} personne(s) ajoutée(s). Complétez leur fonction, leur caisse et leur salaire.', [count])); }}/>}

    {raising && <Modal title={t('Nouveau salaire — {0}', [raising.name])} onClose={() => setRaising(null)}>
      <form className="space-y-3 text-sm" onSubmit={async event => {
        event.preventDefault();
        try { await monthlyReportApi.addRate(raising.id, { fromMonth: raising.fromMonth, amount: Number(raising.amount), reason: raising.reason }); setRaising(null); await done(t('Nouveau salaire enregistré.')); }
        catch (e) { setError(failure(e, 'Enregistrement impossible.')); setRaising(null); }
      }}>
        <p className="rounded-lg bg-slate-50 p-2.5 text-slate-700">{t('Le nouveau salaire s’applique à partir du mois choisi ; les mois précédents gardent l’ancien.')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="font-medium text-slate-700">{t('À partir de')}<input required type="month" value={raising.fromMonth} onChange={e => setRaising({ ...raising, fromMonth: e.target.value })} className={`${input} mt-1`}/></label>
          <label className="font-medium text-slate-700">{t('Salaire mensuel (F CFA)')}<input required type="number" min={1} step={1} value={raising.amount} onChange={e => setRaising({ ...raising, amount: e.target.value })} className={`${input} mt-1`}/></label>
        </div>
        <label className="block font-medium text-slate-700">{t('Motif')}<input required maxLength={200} value={raising.reason} onChange={e => setRaising({ ...raising, reason: e.target.value })} placeholder={t('Augmentation, changement de poste…')} className={`${input} mt-1`}/></label>
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-3"><button type="button" onClick={() => setRaising(null)} className={`${button} border border-slate-200`}>{t('Annuler')}</button><button className={`${button} bg-emerald-800 text-white`}>{t('Enregistrer')}</button></div>
      </form>
    </Modal>}
  </div>;
}

/** Staff list from an Excel or CSV file (the director's « LISTE TELEPHONIQUE »): preview first, then creation. */
function ImportModal({ month, onClose, onDone }: { month: string; onClose: () => void; onDone: (count: number) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [startMonth, setStartMonth] = useState(month);
  const [preview, setPreview] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const check = async (chosen: File | null, start = startMonth) => {
    setFile(chosen); setPreview(null); setError('');
    if (!chosen) return;
    setBusy(true);
    try { setPreview(await monthlyReportApi.importEmployees(chosen, false, start)); } catch (e) { setError(failure(e, 'Fichier illisible.')); } finally { setBusy(false); }
  };
  const apply = async () => {
    if (!file) return;
    setBusy(true); setError('');
    try { const result = await monthlyReportApi.importEmployees(file, true, startMonth); onDone(result.created); } catch (e) { setError(failure(e, 'Import impossible.')); } finally { setBusy(false); }
  };
  const STATUS: Record<string, [string, string]> = { NEW: ['À ajouter', 'text-emerald-700'], EXISTS: ['Déjà dans la liste', 'text-slate-400'], INVALID: ['À corriger', 'text-rose-700'] };
  return <Modal title={t('Importer une liste du personnel')} onClose={onClose} wide>
    <div className="space-y-3 text-sm">
      <p className="rounded-lg bg-slate-50 p-2.5 text-slate-700">{t('Fichier Excel ou CSV avec une colonne « Prénoms Noms » (ou « Prénom » et « Nom ») et une colonne « Téléphone » ; « Fonction », « Salaire » et « Caisse » sont facultatives. Le fichier Excel de la direction peut être envoyé tel quel : sa feuille « LISTE TELEPHONIQUE » est lue. Une personne déjà présente (même numéro ou même nom) n’est pas ajoutée deux fois.')}</p>
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <label className="font-medium text-slate-700">{t('Fichier')}<input type="file" accept=".xlsx,.csv" onChange={e => void check(e.target.files?.[0] || null)} className={`${input} mt-1`}/></label>
        <label className="font-medium text-slate-700">{t('Premier mois payé')}<input type="month" value={startMonth} onChange={e => { setStartMonth(e.target.value); if (file) void check(file, e.target.value); }} className={`${input} mt-1`}/></label>
      </div>
      {busy && <p className="text-slate-500">{t('Lecture du fichier…')}</p>}
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-rose-800">{error}</p>}
      {preview && <>
        <p className="font-semibold text-slate-800">{t('{0} à ajouter · {1} déjà dans la liste · {2} à corriger', [preview.counts.new, preview.counts.exists, preview.counts.invalid])}</p>
        <div className="max-h-80 overflow-auto rounded-lg border border-slate-200"><table className="w-full text-xs">
          <thead className="sticky top-0 bg-slate-50 text-slate-500"><tr><th className="px-2 py-1.5 text-left">{t('Ligne')}</th><th className="px-2 text-left">{t('Prénom')}</th><th className="px-2 text-left">{t('Nom')}</th><th className="px-2 text-left">{t('Téléphone')}</th><th className="px-2 text-left">{t('Fonction')}</th><th className="px-2 text-left">{t('Caisse')}</th><th className="px-2 text-right">{t('Salaire')}</th><th className="px-2 text-left">{t('Situation')}</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{preview.rows.map((row: any) => <tr key={row.line}>
            <td className="px-2 py-1 text-slate-400">{row.line}</td><td className="px-2">{row.firstName}</td><td className="px-2">{row.lastName}</td><td className="px-2 tabular-nums">{phoneText(row.phone)}</td>
            <td className="px-2">{row.job}</td><td className="px-2">{t(row.fundLabel)}</td><td className="px-2 text-right tabular-nums">{row.salary ? money(row.salary) : '—'}</td>
            <td className={`px-2 font-semibold ${STATUS[row.status][1]}`}>{t(STATUS[row.status][0])}{row.problem ? ` : ${row.problem}` : ''}</td>
          </tr>)}</tbody>
        </table></div>
      </>}
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
        <button type="button" onClick={onClose} className={`${button} border border-slate-200`}>{t('Annuler')}</button>
        <button type="button" disabled={busy || !preview?.counts.new} onClick={() => void apply()} className={`${button} bg-emerald-800 text-white`}>{t('Ajouter {0} personne(s)', [preview?.counts.new || 0])}</button>
      </div>
    </div>
  </Modal>;
}

function Modal({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
    <div className={`max-h-[92vh] w-full ${wide ? 'max-w-4xl' : 'max-w-lg'} overflow-y-auto rounded-2xl bg-white shadow-2xl`}>
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-5 py-4"><h3 className="font-bold text-slate-900">{title}</h3><button type="button" onClick={onClose} aria-label={t('Fermer')} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5"/></button></div>
      <div className="p-5">{children}</div>
    </div>
  </div>;
}
