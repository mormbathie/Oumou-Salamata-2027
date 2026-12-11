import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarRange, ChevronLeft, ChevronRight, Download, Lock, PiggyBank, Unlock, Wallet } from 'lucide-react';
import { classesApi, monthlyReportApi, studentsApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { useLiveReload } from '../live/LiveContext';
import { locale, t, translateMessage } from '../i18n';

const money = (value: number) => `${new Intl.NumberFormat(locale()).format(Math.round(Number(value || 0))).replace(/[  ]/g, ' ')} F`;
const amount = (value: number) => value ? new Intl.NumberFormat(locale()).format(Math.round(value)).replace(/[  ]/g, ' ') : '—';
const failure = (e: any, fallback: string) => e?.response?.data?.message ? translateMessage(String(e.response.data.message)) : t(fallback);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const shift = (month: string, delta: number) => { const [y, m] = month.split('-').map(Number); const date = new Date(Date.UTC(y, m - 1 + delta, 15)); return date.toISOString().slice(0, 7); };
const monthText = (month: string, short = false) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString(locale(), { month: short ? 'short' : 'long', year: short ? '2-digit' : 'numeric', timeZone: 'UTC' });
const input = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition disabled:opacity-50';
const card = 'rounded-2xl border border-slate-200 bg-white p-4 shadow-sm';
const METHODS: Record<string, string> = { CASH: 'Espèces', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', BANK_TRANSFER: 'Virement', CHECK: 'Chèque' };
const download = (blob: Blob, name: string) => { const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };

type Tab = 'report' | 'grid' | 'advances';

/**
 * The director's monthly report, as in his Excel book: money collected per class (tuition and journée continue
 * apart), each pot with its salaries and expenses, what remains, and the June down payments kept aside.
 */
export function MonthlyReportPage() {
  const [tab, setTab] = useState<Tab>('report');
  const [month, setMonth] = useState(today().slice(0, 7));
  return <div className="mx-auto max-w-7xl space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold text-slate-900"><PiggyBank className="h-6 w-6 text-emerald-700"/>{t('Bilan du mois')}</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-500">{t('Le calcul que la direction faisait à la main chaque mois : ce que chaque classe a versé (mensualité et journée continue à part), les recettes de chaque caisse, les salaires et les dépenses qu’elle paie, et ce qui reste.')}</p>
      </div>
      <div className="flex gap-1 rounded-xl bg-slate-100 p-1">{([['report', 'Bilan'], ['grid', 'Suivi par classe'], ['advances', 'Acomptes de juin (AVJ)']] as [Tab, string][]).map(([value, label]) =>
        <button key={value} type="button" onClick={() => setTab(value)} className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${tab === value ? 'bg-white text-emerald-800 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>{t(label)}</button>)}</div>
    </header>
    {tab === 'report' && <ReportTab month={month} setMonth={setMonth}/>}
    {tab === 'grid' && <GridTab/>}
    {tab === 'advances' && <AdvancesTab/>}
  </div>;
}

function MonthPicker({ month, setMonth }: { month: string; setMonth: (value: string) => void }) {
  return <div className="flex items-center gap-1">
    <button type="button" onClick={() => setMonth(shift(month, -1))} aria-label={t('Mois précédent')} className="rounded-lg border border-slate-200 bg-white p-2 hover:bg-slate-50"><ChevronLeft className="h-4 w-4"/></button>
    <input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} className={`${input} w-40`} aria-label={t('Mois')}/>
    <button type="button" onClick={() => setMonth(shift(month, 1))} aria-label={t('Mois suivant')} className="rounded-lg border border-slate-200 bg-white p-2 hover:bg-slate-50"><ChevronRight className="h-4 w-4"/></button>
  </div>;
}

function ReportTab({ month, setMonth }: { month: string; setMonth: (value: string) => void }) {
  const { hasRole } = useAuth();
  const manager = hasRole(['ADMIN', 'DIRECTEUR']), admin = hasRole(['ADMIN']);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [allFunds, setAllFunds] = useState(false);
  const load = async () => {
    setLoading(true); setError('');
    try { setData(await monthlyReportApi.report(month)); } catch (e) { setData(null); setError(failure(e, 'Impossible de calculer le bilan.')); } finally { setLoading(false); }
  };
  useEffect(() => { setNotice(''); void load(); }, [month]);
  useLiveReload(() => load(), ['finances', 'cashbook', 'monthly-report']);
  const exportExcel = async () => { try { download(await monthlyReportApi.export(month), `bilan-${month}.xlsx`); } catch { setError(t('Export impossible. Réessayez.')); } };
  const close = async () => {
    const note = window.prompt(t('Clôturer le bilan de {0} ? Ses chiffres seront conservés tels quels. Note (facultatif) :', [monthText(month)]));
    if (note === null) return;
    try { await monthlyReportApi.close(month, note); setNotice(t('Bilan clôturé.')); await load(); } catch (e) { setError(failure(e, 'Clôture impossible.')); }
  };
  const reopen = async () => {
    const reason = window.prompt(t('Motif de la réouverture du bilan de {0} :', [monthText(month)]));
    if (reason === null) return;
    try { await monthlyReportApi.reopen(month, reason); setNotice(t('Bilan rouvert.')); await load(); } catch (e) { setError(failure(e, 'Réouverture impossible.')); }
  };
  const funds = useMemo(() => (data?.funds || []).filter((fund: any) => allFunds || fund.income || fund.charges), [data, allFunds]);

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <MonthPicker month={month} setMonth={setMonth}/>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => void exportExcel()} disabled={!data} className={`${button} border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}><Download className="h-4 w-4"/>{t('Télécharger Excel')}</button>
        {manager && data && !data.closing && <button type="button" onClick={() => void close()} className={`${button} bg-emerald-800 text-white hover:bg-emerald-900`}><Lock className="h-4 w-4"/>{t('Clôturer le mois')}</button>}
        {admin && data?.closing && <button type="button" onClick={() => void reopen()} className={`${button} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}><Unlock className="h-4 w-4"/>{t('Rouvrir')}</button>}
      </div>
    </div>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {loading && !data && <p className="p-6 text-center text-sm text-slate-500">{t('Calcul du bilan…')}</p>}
    {data?.closing && <p className={`rounded-xl border p-3 text-sm ${data.closing.changed ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`}>
      <Lock className="mr-1 inline h-4 w-4"/>{t('Clôturé le {0} par {1}.', [new Date(data.closing.closedAt).toLocaleDateString(locale()), data.closing.actorName])}{data.closing.note ? ` « ${data.closing.note} »` : ''}
      {data.closing.changed && <> {t('Des opérations ont changé depuis : restant à la clôture {0}, restant aujourd’hui {1}.', [money(data.closing.totals?.net), money(data.totals.net)])}</>}
    </p>}

    {data && <>
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {([
          ['Recettes du mois', data.totals.income, 'text-emerald-700', null],
          ['Salaires du mois', data.totals.salaries, 'text-rose-700', t('Versé : {0}', [money(data.totals.salariesPaid)])],
          ['Autres dépenses', data.totals.expenses, 'text-rose-700', null],
          [`Restant de ${monthText(month)}`, data.totals.net, data.totals.net < 0 ? 'text-rose-700' : 'text-slate-900', null],
          ['Restant cumulé de l’année', data.cumulative.balance, data.cumulative.balance < 0 ? 'text-rose-700' : 'text-emerald-800', t('{0} mois précédents : {1}', [data.cumulative.previousMonths, money(data.cumulative.carried)])],
        ] as [string, number, string, string | null][]).map(([label, value, color, hint]) => <div key={label} className={card}>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{t(label)}</p>
          <p className={`mt-1 text-xl font-bold tabular-nums ${color}`}>{money(value)}</p>
          {hint && <p className="mt-0.5 text-xs text-slate-500">{hint}</p>}
        </div>)}
      </section>

      <section className={card}>
        <h3 className="mb-1 font-bold text-slate-900">{t('Encaissements des familles par classe')}</h3>
        <p className="mb-3 text-xs text-slate-500">{t('Argent reçu ce mois-ci. La mensualité d’un élève en journée continue est partagée : la mensualité ordinaire de sa classe d’abord, le reste pour la journée continue. Les avances sur un mois à venir (acompte de juin) sont à part et comptent dans le bilan du mois qu’elles paient.')}</p>
        <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>
            <th className="px-2 py-2 text-left">{t('Classe')}</th><th className="px-2 text-right">{t('Mensualités')}</th><th className="px-2 text-right">{t('Journée continue')}</th>
            <th className="px-2 text-right">{t('dont retards')}</th><th className="px-2 text-right" title={t('Payé avant ce mois pour ce mois')}>{t('Acomptes reçus avant')}</th>
            <th className="px-2 text-right">{t('Total')}</th><th className="px-2 text-right">{t('Avances (AVJ)')}</th><th className="px-2 text-right">{t('Élèves à jour')}</th><th className="px-2 text-right">{t('Reste à encaisser du mois')}</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">{data.classes.map((row: any) => <tr key={row.classroomId || 'none'} className="hover:bg-slate-50">
            <td className="px-2 py-2 font-semibold text-slate-800">{row.name}{row.daara && <span className="ml-1 rounded bg-teal-50 px-1.5 text-xs font-normal text-teal-700">{t('hifz')}</span>}</td>
            <td className="px-2 text-right">{amount(row.tuition)}</td><td className="px-2 text-right">{amount(row.fullDay)}</td>
            <td className="px-2 text-right text-amber-700">{amount(row.late)}</td><td className="px-2 text-right text-slate-500">{amount(row.earlier)}</td>
            <td className="px-2 text-right font-semibold">{amount(row.total)}</td><td className="px-2 text-right text-sky-700">{amount(row.advance)}</td>
            <td className="px-2 text-right">{row.expected.count ? `${row.expected.paidCount}/${row.expected.count}` : '—'}</td>
            <td className={`px-2 text-right ${row.expected.balance ? 'text-rose-700' : 'text-slate-400'}`}>{amount(row.expected.balance)}</td>
          </tr>)}</tbody>
          <tfoot className="border-t-2 border-slate-200 font-bold tabular-nums"><tr>
            <td className="px-2 py-2">{t('TOTAL')}</td><td className="px-2 text-right">{amount(data.classTotals.tuition)}</td><td className="px-2 text-right">{amount(data.classTotals.fullDay)}</td>
            <td className="px-2 text-right text-amber-700">{amount(data.classTotals.late)}</td><td className="px-2 text-right">{amount(data.classTotals.earlier)}</td>
            <td className="px-2 text-right">{amount(data.classTotals.total)}</td><td className="px-2 text-right text-sky-700">{amount(data.classTotals.advance)}</td><td/>
            <td className="px-2 text-right text-rose-700">{amount(data.classTotals.balance)}</td>
          </tr></tfoot>
        </table></div>
      </section>

      <section className={card}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div><h3 className="font-bold text-slate-900">{t('Caisses')}</h3><p className="text-xs text-slate-500">{t('Chaque caisse paie ses propres salaires et dépenses : la mensualité paie les enseignants et le loyer, la journée continue son personnel, le karaté son professeur, le transport le chauffeur…')}</p></div>
          <label className="flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" checked={allFunds} onChange={e => setAllFunds(e.target.checked)}/>{t('Afficher les caisses sans mouvement')}</label>
        </div>
        <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr>
            <th className="px-2 py-2 text-left">{t('Caisse')}</th><th className="px-2 text-right">{t('Recettes familles')}</th><th className="px-2 text-right">{t('Autres entrées')}</th>
            <th className="px-2 text-right">{t('Salaires du mois')}</th><th className="px-2 text-right">{t('Autres dépenses')}</th><th className="px-2 text-right">{t('Restant')}</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100 tabular-nums">{funds.map((fund: any) => <tr key={fund.key}>
            <td className="px-2 py-2 font-semibold text-slate-800">{t(fund.label)}</td>
            <td className="px-2 text-right">{amount(fund.families)}</td><td className="px-2 text-right">{amount(fund.cashbookIncome)}</td>
            <td className="px-2 text-right text-rose-700" title={fund.salariesDue !== fund.salariesPaid ? t('Dû {0} · versé {1}', [money(fund.salariesDue), money(fund.salariesPaid)]) : undefined}>{fund.salaries ? `−${amount(fund.salaries)}` : '—'}</td>
            <td className="px-2 text-right text-rose-700">{fund.expenses ? `−${amount(fund.expenses)}` : '—'}</td>
            <td className={`px-2 text-right font-bold ${fund.net < 0 ? 'text-rose-700' : 'text-emerald-800'}`}>{money(fund.net)}</td>
          </tr>)}</tbody>
          <tfoot className="border-t-2 border-slate-200 font-bold tabular-nums"><tr>
            <td className="px-2 py-2">{t('TOTAL')}</td><td className="px-2 text-right">{amount(data.funds.reduce((s: number, f: any) => s + f.families, 0))}</td>
            <td className="px-2 text-right">{amount(data.funds.reduce((s: number, f: any) => s + f.cashbookIncome, 0))}</td>
            <td className="px-2 text-right text-rose-700">−{amount(data.totals.salaries)}</td><td className="px-2 text-right text-rose-700">−{amount(data.totals.expenses)}</td>
            <td className={`px-2 text-right ${data.totals.net < 0 ? 'text-rose-700' : 'text-emerald-800'}`}>{money(data.totals.net)}</td>
          </tr></tfoot>
        </table></div>
      </section>

      <div className="grid gap-5 lg:grid-cols-3">
        <section className={card}>
          <div className="mb-2 flex items-center justify-between"><h3 className="font-bold text-slate-900">{t('Salaires du mois')}</h3><Link to="/salaries" className="text-xs font-semibold text-emerald-700 hover:underline">{t('Gérer les salaires')}</Link></div>
          {!data.salaries.length ? <p className="text-sm text-slate-500">{t('Aucun salaire pour ce mois. Ajoutez le personnel dans la page Salaires.')}</p>
            : <ul className="divide-y divide-slate-100 text-sm">{data.salaries.map((row: any) => <li key={row.employeeId} className="flex items-start justify-between gap-2 py-1.5">
              <span className="min-w-0"><span className="block truncate font-medium text-slate-800">{row.name}</span><span className="text-xs text-slate-500">{row.job} · {t(row.fundLabel)}</span></span>
              <span className="text-right tabular-nums"><span className="block font-semibold">{money(row.due || row.paid)}</span>{row.paid < row.due && <span className="text-xs text-amber-700">{t('reste {0}', [money(row.due - row.paid)])}</span>}</span>
            </li>)}</ul>}
        </section>
        <section className={card}>
          <h3 className="mb-2 font-bold text-slate-900">{t('Recettes par origine')}</h3>
          {!data.sources.length ? <p className="text-sm text-slate-500">{t('Aucune recette ce mois-ci.')}</p>
            : <ul className="divide-y divide-slate-100 text-sm">{data.sources.map((row: any) => <li key={row.fundKey + row.label} className="flex justify-between gap-2 py-1.5"><span className="text-slate-700">{row.label}</span><span className="font-semibold tabular-nums text-emerald-700">{money(row.amount)}</span></li>)}</ul>}
        </section>
        <section className={card}>
          <div className="mb-2 flex items-center justify-between"><h3 className="font-bold text-slate-900">{t('Dépenses (hors salaires)')}</h3><Link to="/cashbook" className="text-xs font-semibold text-emerald-700 hover:underline">{t('Cahier de caisse')}</Link></div>
          {!data.expenses.length ? <p className="text-sm text-slate-500">{t('Aucune dépense saisie ce mois-ci.')}</p>
            : <ul className="divide-y divide-slate-100 text-sm">{data.expenses.map((row: any) => <li key={row.fundKey + row.category} className="flex justify-between gap-2 py-1.5"><span className="text-slate-700">{row.category} <span className="text-xs text-slate-400">({row.count}) · {t(data.funds.find((f: any) => f.key === row.fundKey)?.label || '')}</span></span><span className="font-semibold tabular-nums text-rose-700">{money(row.amount)}</span></li>)}</ul>}
        </section>
      </div>

      {data.history.length > 0 && <section className={card}>
        <h3 className="mb-2 flex items-center gap-2 font-bold text-slate-900"><CalendarRange className="h-4 w-4 text-slate-500"/>{t('Mois précédents de l’année {0}', [data.academicYear?.name || ''])}</h3>
        <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm tabular-nums">
          <thead className="text-xs uppercase text-slate-500"><tr><th className="py-1 text-left">{t('Mois')}</th><th className="text-right">{t('Recettes')}</th><th className="text-right">{t('Salaires et dépenses')}</th><th className="text-right">{t('Restant')}</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{data.history.map((row: any) => <tr key={row.month} className="cursor-pointer hover:bg-slate-50" onClick={() => setMonth(row.month)}>
            <td className="py-1.5 capitalize text-emerald-800 underline-offset-2 hover:underline">{monthText(row.month)}</td><td className="text-right">{amount(row.income)}</td><td className="text-right text-rose-700">{amount(row.charges)}</td>
            <td className={`text-right font-semibold ${row.net < 0 ? 'text-rose-700' : ''}`}>{money(row.net)}</td>
          </tr>)}</tbody>
        </table></div>
      </section>}
    </>}
  </div>;
}

const KINDS: [string, string][] = [['TUITION', 'Mensualités'], ['KARATE', 'Karaté'], ['TRANSPORT', 'Transport'], ['EVENING', 'Cours du soir']];
const CELL: Record<string, { text: string; className: string }> = {
  PAID: { text: 'Payé', className: 'bg-emerald-50 text-emerald-800' },
  PARTIAL: { text: 'Partiel', className: 'bg-amber-50 text-amber-800' },
  LATE: { text: 'Impayé', className: 'bg-rose-50 text-rose-700' },
  UNPAID: { text: 'À payer', className: 'bg-slate-50 text-slate-500' },
  INCLUDED: { text: 'Inclus', className: 'bg-slate-50 text-slate-400' },
  EXEMPT: { text: 'Exonéré', className: 'bg-slate-50 text-slate-400' },
  STOPPED: { text: 'Arrêt', className: 'bg-slate-100 text-slate-400' },
  NONE: { text: '—', className: 'text-slate-300' },
  BEFORE: { text: '', className: '' },
};

/** The class sheets of the Excel book: one line per pupil, one column per month. */
function GridTab() {
  const [classes, setClasses] = useState<any[]>([]);
  const [kind, setKind] = useState('TUITION');
  const [classroomId, setClassroomId] = useState('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  useEffect(() => { classesApi.getAll().then((rows: any[]) => { setClasses(rows); if (rows[0]) setClassroomId(current => current || rows[0].id); }).catch(() => setError(t('Impossible de charger les classes.'))); }, []);
  const load = async () => {
    if (kind === 'TUITION' && !classroomId) return;
    setLoading(true); setError('');
    try { setData(await monthlyReportApi.grid({ kind, classroomId: classroomId || undefined })); } catch (e) { setData(null); setError(failure(e, 'Impossible de charger le suivi.')); } finally { setLoading(false); }
  };
  useEffect(() => { void load(); }, [kind, classroomId]);
  useLiveReload(() => load(), ['finances']);
  const current = today().slice(0, 7);
  return <section className={`${card} space-y-3`}>
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-xs font-medium text-slate-600">{t('Suivi')}<select value={kind} onChange={e => setKind(e.target.value)} className={`${input} mt-1 w-44`}>{KINDS.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
      <label className="text-xs font-medium text-slate-600">{t('Classe')}<select value={classroomId} onChange={e => setClassroomId(e.target.value)} className={`${input} mt-1 w-48`}>
        {kind !== 'TUITION' && <option value="">{t('Toutes les classes')}</option>}
        {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>
      <p className="max-w-xl text-xs text-slate-500">{t('« P. tard » : payé après le mois concerné. « Avance » : payé avant le mois (acompte). En journée continue, la part journée continue de la mensualité apparaît au survol.')}</p>
    </div>
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-2 text-sm text-rose-800">{error}</p>}
    {loading && !data && <p className="p-4 text-center text-sm text-slate-500">{t('Chargement…')}</p>}
    {data && (!data.rows.length ? <p className="p-6 text-center text-sm text-slate-500">{t('Aucun élève concerné.')}</p>
      : <div className="overflow-x-auto"><table className="w-full border-separate border-spacing-0 text-xs">
        <thead><tr className="text-slate-500">
          <th className="sticky left-0 z-10 bg-white px-2 py-2 text-left">{t('N°')}</th><th className="sticky left-8 z-10 bg-white px-2 text-left">{t('Prénoms et nom')}</th>
          {data.months.map((m: any) => <th key={m.month} className={`px-1 text-center capitalize ${m.month === current ? 'text-emerald-800' : ''}`}>{monthText(m.month, true)}</th>)}
          <th className="px-2 text-right">{t('Payé')}</th><th className="px-2 text-right">{t('Reste')}</th>
        </tr></thead>
        <tbody>{data.rows.map((row: any, index: number) => <tr key={row.studentId} className={row.stopped ? 'opacity-60' : ''}>
          <td className="sticky left-0 z-10 border-t border-slate-100 bg-white px-2 py-1 text-slate-400">{index + 1}</td>
          <td className="sticky left-8 z-10 whitespace-nowrap border-t border-slate-100 bg-white px-2 font-medium text-slate-800">{row.name}{row.fullDay && kind === 'TUITION' && <span className="ml-1 rounded bg-indigo-50 px-1 text-[10px] text-indigo-700">JC</span>}{!classroomId && <span className="ml-1 text-slate-400">{row.classroom}</span>}</td>
          {row.cells.map((cell: any) => { const style = CELL[cell.status] || CELL.NONE; return <td key={cell.month} className="border-t border-slate-100 p-0.5">
            <div title={cell.amount ? `${money(cell.paid)} / ${money(cell.amount)}${cell.fullDay ? ` · ${t('dont journée continue {0}', [money(cell.fullDay)])}` : ''}` : undefined} className={`rounded px-1 py-1 text-center tabular-nums ${style.className}`}>
              {cell.status === 'PAID' ? amount(cell.paid) : cell.status === 'PARTIAL' ? `${amount(cell.paid)}/${amount(cell.amount)}` : t(style.text)}
              {cell.paidLate && <span className="block text-[10px] font-semibold text-amber-700">{t('P. tard')}</span>}
              {cell.paidAhead && <span className="block text-[10px] font-semibold text-sky-700">{t('Avance')}</span>}
            </div></td>; })}
          <td className="border-t border-slate-100 px-2 text-right font-semibold tabular-nums">{amount(row.paid)}</td>
          <td className={`border-t border-slate-100 px-2 text-right tabular-nums ${row.balance ? 'text-rose-700' : 'text-slate-400'}`}>{amount(row.balance)}</td>
        </tr>)}</tbody>
        <tfoot><tr className="font-bold">
          <td/><td className="px-2 py-2">{t('TOTAL encaissé')}</td>
          {data.months.map((m: any) => <td key={m.month} className="px-1 text-center tabular-nums">{amount(m.paid)}</td>)}
          <td className="px-2 text-right tabular-nums">{amount(data.rows.reduce((s: number, r: any) => s + r.paid, 0))}</td>
          <td className="px-2 text-right tabular-nums text-rose-700">{amount(data.rows.reduce((s: number, r: any) => s + r.balance, 0))}</td>
        </tr></tfoot>
      </table></div>)}
  </section>;
}

/** June down payments ("AVJ"): from January some families pay part of June ahead. */
function AdvancesTab() {
  const [data, setData] = useState<any>(null);
  const [students, setStudents] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({ studentId: '', month: '', amount: '', paymentMethod: 'CASH', paymentDate: today(), reference: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = async () => {
    try { const result = await monthlyReportApi.advances(); setData(result); setForm(current => ({ ...current, month: current.month || result.juneMonth })); }
    catch (e) { setError(failure(e, 'Impossible de charger les acomptes.')); }
  };
  useEffect(() => { void load(); studentsApi.getAll({ status: 'ACTIVE' }).then(setStudents).catch(() => {}); }, []);
  useLiveReload(() => load(), ['finances']);
  const found = useMemo(() => { const term = search.trim().toLowerCase(); return term.length < 2 ? [] : students.filter(s => `${s.firstName} ${s.lastName} ${s.matricule}`.toLowerCase().includes(term)).slice(0, 8); }, [search, students]);
  const selected = students.find(s => s.id === form.studentId);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const result = await monthlyReportApi.recordAdvance({ ...form, amount: Number(form.amount), clientRequestId: crypto.randomUUID?.() });
      setNotice(t('Acompte de {0} enregistré pour {1} (reçu {2}). Reste sur la mensualité : {3}.', [money(Number(form.amount)), `${selected?.firstName} ${selected?.lastName}`, result?.createdPayment?.paymentNumber || '', money(result?.balance ?? 0)]));
      setForm({ ...form, studentId: '', amount: '', reference: '' }); setSearch(''); await load();
    } catch (e) { setError(failure(e, 'Enregistrement impossible.')); } finally { setBusy(false); }
  };
  return <div className="space-y-5">
    <section className={card}>
      <h3 className="mb-1 flex items-center gap-2 font-bold text-slate-900"><Wallet className="h-5 w-5 text-sky-700"/>{t('Encaisser un acompte')}</h3>
      <p className="mb-3 text-xs text-slate-500">{t('La mensualité du mois choisi est préparée à l’avance (même montant et mêmes réductions que la facturation du 1er) et l’acompte y est enregistré avec son reçu. Le 1er du mois, elle n’est pas facturée une deuxième fois : il ne reste que le solde.')}</p>
      <form onSubmit={submit} className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-6">
        <div className="relative lg:col-span-2">
          <label className="font-medium text-slate-700">{t('Élève')}<input value={selected ? `${selected.firstName} ${selected.lastName} · ${selected.matricule}` : search} onChange={e => { setSearch(e.target.value); setForm({ ...form, studentId: '' }); }} placeholder={t('Nom ou matricule…')} className={`${input} mt-1`}/></label>
          {!selected && found.length > 0 && <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">{found.map(s => <li key={s.id}><button type="button" onClick={() => setForm({ ...form, studentId: s.id })} className="w-full px-3 py-2 text-left hover:bg-emerald-50">{s.firstName} {s.lastName} <span className="text-xs text-slate-500">· {s.matricule}</span></button></li>)}</ul>}
        </div>
        <label className="font-medium text-slate-700">{t('Mois payé d’avance')}<input type="month" required value={form.month} onChange={e => setForm({ ...form, month: e.target.value })} className={`${input} mt-1`}/></label>
        <label className="font-medium text-slate-700">{t('Montant (F CFA)')}<input required type="number" min={1} step={1} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} className={`${input} mt-1`}/></label>
        <label className="font-medium text-slate-700">{t('Mode')}<select value={form.paymentMethod} onChange={e => setForm({ ...form, paymentMethod: e.target.value })} className={`${input} mt-1`}>{Object.entries(METHODS).map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}</select></label>
        <label className="font-medium text-slate-700">{t('Date')}<input type="date" required max={today()} value={form.paymentDate} onChange={e => setForm({ ...form, paymentDate: e.target.value })} className={`${input} mt-1`}/></label>
        <input value={form.reference} onChange={e => setForm({ ...form, reference: e.target.value })} maxLength={100} placeholder={t('Référence Wave / Orange Money (facultatif)')} className={`${input} sm:col-span-2 lg:col-span-5`}/>
        <button disabled={busy || !form.studentId || !(Number(form.amount) > 0)} className={`${button} bg-sky-700 text-white hover:bg-sky-800`}>{t(busy ? 'Enregistrement…' : 'Enregistrer l’acompte')}</button>
      </form>
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-2 text-sm text-rose-800">{error}</p>}
      {notice && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800">{notice}</p>}
    </section>
    {data && <section className={card}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h3 className="font-bold text-slate-900">{t('Acomptes reçus — {0}', [data.academicYear.name])}</h3><p className="text-sm font-bold text-sky-800">{t('Total : {0}', [money(data.total)])}</p></div>
      {!data.rows.length ? <p className="text-sm text-slate-500">{t('Aucun acompte pour l’instant.')}</p>
        : <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-sm tabular-nums">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500"><tr><th className="px-2 py-2 text-left">{t('Classe')}</th><th className="px-2 text-left">{t('Élève')}</th><th className="px-2 text-left">{t('Mois')}</th><th className="px-2 text-right">{t('Mensualité')}</th><th className="px-2 text-right">{t('Acomptes')}</th><th className="px-2 text-left">{t('Versements')}</th><th className="px-2 text-right">{t('Reste')}</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{data.rows.map((row: any) => <tr key={row.invoiceId}>
            <td className="px-2 py-2">{row.classroom}</td><td className="px-2 font-medium text-slate-800">{row.name} <span className="text-xs text-slate-400">{row.matricule}</span></td>
            <td className="px-2 capitalize">{monthText(row.month)}</td><td className="px-2 text-right">{amount(row.amount)}</td><td className="px-2 text-right font-semibold text-sky-800">{amount(row.advance)}</td>
            <td className="px-2 text-xs text-slate-500">{row.payments.map((p: any) => `${new Date(p.paymentDate).toLocaleDateString(locale(), { timeZone: 'UTC' })} : ${amount(p.amount)}`).join(' · ')}</td>
            <td className={`px-2 text-right ${row.balance ? 'text-rose-700' : 'text-emerald-700'}`}>{row.balance ? amount(row.balance) : t('Soldé')}</td>
          </tr>)}</tbody>
        </table></div>}
    </section>}
  </div>;
}
