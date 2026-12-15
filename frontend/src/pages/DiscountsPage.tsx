import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import { discountsApi, studentsApi } from '../services/api';
import { locale, t } from '../i18n';

const money = (n: number) => Number(n || 0).toLocaleString(locale()) + ' F CFA';
const inputClass = 'mt-1 w-full rounded-lg border border-slate-300 bg-white p-3';
export const discountCategories: Record<string, string> = { SOCIAL_CASE: 'Cas social', SIBLINGS: 'Fratrie', STAFF_CHILD: 'Enfant du personnel', OTHER: 'Autre réduction' };
const monthName = (m?: string | null) => m ? new Date(m + '-01T00:00:00Z').toLocaleDateString(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }) : '';
export const ruleLabel = (kind?: string | null, value?: number | null) => !kind ? t('Aucune') : kind === 'PERCENT' ? (value === 100 ? t('Gratuité (100 %)') : `−${value} %`) : `−${money(Number(value))}`;
function Part({ title, kind, value, setKind, setValue, disabled }: { title: string; kind: string; value: string; setKind: (v: string) => void; setValue: (v: string) => void; disabled: boolean }) {
  return <fieldset className="rounded-lg border border-slate-200 p-3"><legend className="px-1 text-sm font-semibold">{title}</legend>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block text-sm">{t('Type')}<select disabled={disabled} className={inputClass} value={kind} onChange={e => { setKind(e.target.value); setValue(e.target.value === 'PERCENT' ? '50' : ''); }}>
        <option value="">{t('Aucune réduction')}</option><option value="PERCENT">{t('Pourcentage')}</option><option value="AMOUNT">{t('Montant fixe (F CFA)')}</option></select></label>
      {kind && <label className="block text-sm">{kind === 'PERCENT' ? t('Pourcentage (100 = gratuité)') : t('Montant retiré (F CFA)')}<input required disabled={disabled} type="number" min="1" max={kind === 'PERCENT' ? 100 : undefined} step="1" className={inputClass} value={value} onChange={e => setValue(e.target.value)} /></label>}
    </div></fieldset>;
}
/** Summary of the monthly invoices recalculated by a discount change. */
function syncText(result: any) {
  const money = (n: number) => `${Number(n || 0).toLocaleString('fr-FR')} F`;
  const changed = (result?.invoicesChanged || []).map((r: any) => `${r.month} : ${money(r.before)} → ${money(r.after)}`);
  const review = (result?.invoicesToReview || []).map((r: any) => `${r.month} (déjà payé ${money(r.paid)}, nouveau montant ${money(r.after)})`);
  return (changed.length ? ` Mensualités recalculées — ${changed.join(' ; ')}.` : ' Aucune mensualité déjà émise à recalculer.')
    + (review.length ? ` À vérifier : ${review.join(' ; ')}.` : '');
}

export function DiscountsPage() {
  const { hasRole } = useAuth(); const canManage = hasRole('ADMIN') || hasRole('DIRECTEUR');
  const [data, setData] = useState<any>(null), [students, setStudents] = useState<any[]>([]);
  const [search, setSearch] = useState(''), [studentId, setStudentId] = useState(''), [category, setCategory] = useState('SOCIAL_CASE');
  const [regKind, setRegKind] = useState(''), [regValue, setRegValue] = useState(''), [tuiKind, setTuiKind] = useState('PERCENT'), [tuiValue, setTuiValue] = useState('50');
  const [startMonth, setStartMonth] = useState(''), [endMonth, setEndMonth] = useState(''), [reason, setReason] = useState('');
  const [revoking, setRevoking] = useState<any>(null), [revokeReason, setRevokeReason] = useState(''), [filter, setFilter] = useState('ACTIVE');
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [busy, setBusy] = useState(false), [loading, setLoading] = useState(true);
  const pending = useRef(false);
  const load = async () => { const [d, s] = await Promise.all([discountsApi.list(), studentsApi.getAll()]); setData(d); setStudents(s); };
  useEffect(() => { void load().catch(e => setError(e.response?.data?.message || t('Unable to load data.'))).finally(() => setLoading(false)); }, []);
  const perform = async (work: () => Promise<void>) => {
    if (pending.current) return; pending.current = true; setBusy(true); setError(''); setMessage('');
    try { await work(); await load(); }
    catch (e: any) { setError(e.response?.data?.message || t('Unable to complete the operation.')); }
    finally { pending.current = false; setBusy(false); }
  };
  const activeIds = new Set((data?.rows || []).filter((r: any) => !r.revokedAt).map((r: any) => r.student.id));
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const candidates = students.filter(s => s.id === studentId || (!s.departure && words.length > 0 && words.every(w => `${s.firstName} ${s.lastName} ${s.matricule}`.toLowerCase().includes(w)))).slice(0, 50);
  const student = students.find(s => s.id === studentId);
  const year = data?.academicYear, minMonth = year?.startDate?.slice(0, 7), maxMonth = year?.endDate?.slice(0, 7);
  const submit = (e: React.FormEvent) => {
    e.preventDefault(); if (!student) return;
    if (!window.confirm(t('Enregistrer cette réduction pour {0} ? Toutes ses mensualités de l’année (déjà émises et à venir) seront recalculées ; l’inscription aussi si une réduction y est demandée. Les paiements ne changent pas.', [`${student.firstName} ${student.lastName}`]))) return;
    void perform(async () => {
      const result = await discountsApi.create({ studentId, category, reason, registrationKind: regKind || null, registrationValue: regKind ? Number(regValue) : null, tuitionKind: tuiKind || null, tuitionValue: tuiKind ? Number(tuiValue) : null, startMonth: tuiKind && startMonth ? startMonth : null, endMonth: tuiKind && endMonth ? endMonth : null });
      setMessage(t('Réduction enregistrée pour {0}.', [`${student.firstName} ${student.lastName}`]) + syncText(result)); setStudentId(''); setSearch(''); setReason(''); setStartMonth(''); setEndMonth('');
    });
  };
  const revoke = (e: React.FormEvent) => {
    e.preventDefault(); if (!revoking) return;
    void perform(async () => { const result = await discountsApi.revoke(revoking.id, { reason: revokeReason }); setMessage(t('Réduction retirée : ses mensualités reviennent au plein tarif.') + syncText(result)); setRevoking(null); setRevokeReason(''); });
  };
  const rows = (data?.rows || []).filter((r: any) => filter === 'ALL' || (filter === 'ACTIVE' ? !r.revokedAt : !!r.revokedAt));
  return <div className="mx-auto max-w-6xl space-y-5">
    <header><h1 className="text-xl font-bold">{t('Réductions et cas sociaux')}</h1>
      <p className="mt-2 text-sm text-slate-600">{t('Les mensualités de l’élève suivent toujours sa réduction active : en ajouter, en retirer ou la remplacer recalcule toutes ses mensualités de l’année, déjà émises comprises. Les paiements ne sont jamais modifiés ; une mensualité déjà payée au-delà du nouveau montant est signalée à vérifier. Chaque décision est conservée avec son motif.')}</p>
      {year && <p className="mt-1 text-sm text-slate-500">{t('Année scolaire')} : <b>{year.name}</b></p>}</header>
    {loading && <p>{t('Loading…')}</p>}
    {data && <div className="grid gap-3 sm:grid-cols-4">{[[t('Réductions actives'), String(data.totals.active)], [t('Cas sociaux actifs'), String(data.totals.socialCases)], [t('Remises sur inscriptions'), money(data.totals.registration)], [t('Remises sur mensualités'), money(data.totals.tuition)]].map(([label, value]) => <div key={label} className="rounded-xl border bg-white p-4"><p className="text-sm text-slate-500">{label}</p><strong className="text-xl text-emerald-800">{value}</strong></div>)}</div>}
    {error && <p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-800">{error}</p>}{message && <p role="status" className="rounded-xl bg-emerald-50 p-4 text-emerald-800">{message}</p>}
    {!canManage && <p className="rounded-xl border bg-white p-4 text-sm">{t('Consultation uniquement. Seuls l’administrateur et le directeur peuvent accorder ou retirer une réduction.')}</p>}
    {canManage && <form onSubmit={submit} className="space-y-4 rounded-xl border bg-white p-5"><h2 className="font-bold">{t('Accorder une réduction')}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">{t('Rechercher un élève (nom ou matricule)')}<input disabled={busy} className={inputClass} value={search} onChange={e => setSearch(e.target.value)} /></label>
        <label className="block text-sm">{t('Student')}<select required disabled={busy} className={inputClass} value={studentId} onChange={e => setStudentId(e.target.value)}><option value="">{words.length ? t('Choose a student') : t('Tapez d’abord un nom')}</option>{candidates.map(s => <option key={s.id} value={s.id} disabled={activeIds.has(s.id)}>{s.firstName} {s.lastName} · {s.matricule}{s.enrollments?.[0]?.classroom?.name ? ' · ' + s.enrollments[0].classroom.name : ''}{activeIds.has(s.id) ? ' · ' + t('réduction déjà active') : ''}</option>)}</select></label>
        <label className="block text-sm">{t('Catégorie')}<select disabled={busy} className={inputClass} value={category} onChange={e => setCategory(e.target.value)}>{Object.entries(discountCategories).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</select></label>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <Part title={t('Inscription')} kind={regKind} value={regValue} setKind={setRegKind} setValue={setRegValue} disabled={busy} />
        <Part title={t('Mensualités')} kind={tuiKind} value={tuiValue} setKind={setTuiKind} setValue={setTuiValue} disabled={busy} />
      </div>
      {regKind && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t('La facture d’inscription actuelle sera réduite immédiatement. Impossible si l’élève a déjà payé plus que le montant réduit.')}</p>}
      {tuiKind && <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">{t('Premier mois concerné (facultatif)')}<input disabled={busy} type="month" min={minMonth} max={maxMonth} className={inputClass} value={startMonth} onChange={e => setStartMonth(e.target.value)} /></label>
        <label className="block text-sm">{t('Dernier mois concerné (facultatif)')}<input disabled={busy} type="month" min={startMonth || minMonth} max={maxMonth} className={inputClass} value={endMonth} onChange={e => setEndMonth(e.target.value)} /></label>
        <p className="text-xs text-slate-500 sm:col-span-2">{t('Laissez vide pour toute l’année scolaire. Un montant fixe est retiré de chaque mensualité.')}</p>
      </div>}
      <label className="block text-sm">{t('Motif de la décision')}<textarea required minLength={10} maxLength={1000} disabled={busy} className={inputClass} value={reason} onChange={e => setReason(e.target.value)} placeholder={t('Ex. : famille en difficulté, décision de la direction du 27/11')} /></label>
      <button disabled={busy || !student || (!regKind && !tuiKind)} className="rounded-lg bg-emerald-700 px-4 py-3 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{busy ? t('Saving…') : t('Enregistrer la réduction')}</button>
    </form>}
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="font-bold">{t('Élèves bénéficiaires')}</h2>
        <select className="rounded-lg border border-slate-300 bg-white p-2 text-sm" value={filter} onChange={e => setFilter(e.target.value)}><option value="ACTIVE">{t('Réductions actives')}</option><option value="REVOKED">{t('Réductions retirées')}</option><option value="ALL">{t('Toutes')}</option></select></div>
      {data && !rows.length && <p className="rounded-xl border bg-white p-4 text-sm text-slate-500">{t('Aucune réduction.')}</p>}
      {rows.map((r: any) => <article key={r.id} className={`rounded-xl border bg-white p-4 ${r.revokedAt ? 'opacity-70' : ''}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div><h3 className="font-bold">{r.student.name} · {r.student.matricule}{r.student.classroom ? ' · ' + r.student.classroom : ''}</h3>
            <p className="text-sm"><span className={`mr-2 rounded-full px-2 py-0.5 text-xs font-semibold ${r.category === 'SOCIAL_CASE' ? 'bg-rose-50 text-rose-700' : 'bg-sky-50 text-sky-700'}`}>{t(discountCategories[r.category] || r.category)}</span>
              {t('Inscription')} : <b>{ruleLabel(r.registrationKind, r.registrationValue)}</b> · {t('Mensualités')} : <b>{ruleLabel(r.tuitionKind, r.tuitionValue)}</b>{r.tuitionKind && (r.startMonth || r.endMonth) ? ` (${r.startMonth ? monthName(r.startMonth) : '…'} → ${r.endMonth ? monthName(r.endMonth) : '…'})` : ''}</p>
            <p className="text-sm text-slate-600">{t('Déjà accordé')} : {money(r.grantedRegistration + r.grantedTuition)}{r.grantedRegistration ? ` (${t('inscription')} ${money(r.grantedRegistration)})` : ''}</p>
            <p className="text-xs text-slate-500">{t('Motif')} : {r.reason} · {r.actorName} · {new Date(r.createdAt).toLocaleDateString(locale())}</p>
            {r.revokedAt && <p className="text-xs text-amber-800">{t('Retirée le {0} par {1}', [new Date(r.revokedAt).toLocaleDateString(locale()), r.revokedByName])} · {r.revokedReason}</p>}
          </div>
          {canManage && !r.revokedAt && <button type="button" disabled={busy} onClick={() => { setRevoking(r); setRevokeReason(''); }} className="rounded-lg border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-800 disabled:opacity-50">{t('Retirer')}</button>}
        </div>
        {revoking?.id === r.id && <form onSubmit={revoke} className="mt-3 space-y-2 rounded-lg bg-amber-50 p-3"><p className="text-sm text-amber-900">{t('Les prochaines mensualités reviendront au plein tarif. Les factures déjà émises (y compris l’inscription) gardent leur réduction.')}</p>
          <label className="block text-sm">{t('Motif du retrait')}<textarea required minLength={10} maxLength={1000} disabled={busy} className={inputClass} value={revokeReason} onChange={e => setRevokeReason(e.target.value)} /></label>
          <div className="flex gap-2"><button disabled={busy} className="rounded-lg bg-amber-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{t('Confirmer le retrait')}</button><button type="button" onClick={() => setRevoking(null)} className="rounded-lg border px-3 py-2 text-sm">{t('Cancel')}</button></div></form>}
      </article>)}
    </section>
  </div>;
}
