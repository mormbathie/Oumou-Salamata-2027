import { t, locale } from "../i18n/index";
import React, { useEffect, useState } from 'react';
import {
  Users,
  CreditCard,
  CalendarCheck,
  Building,
  ArrowUpRight,
  TrendingUp,
  AlertCircle,
  CheckCircle2,
  Clock,
  Sparkles
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { dashboardApi, type DashboardOverview } from '../services/api';
import { useFeatures } from '../auth/FeaturesContext';
import { PrayerBand, useIslamicToday } from '../components/islamic/IslamicWidgets';
import { MobileHome } from '../components/dashboard/MobileHome';
import { CollectionCalendar, Donut, MonthlyAreaChart, SERIES, Sparkline, fcfa, monthLabel } from '../components/dashboard/DashboardCharts';

export const DashboardPage: React.FC = () => {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState({mode:'today',start:new Date().toISOString().slice(0,10),end:new Date().toISOString().slice(0,10)});
  const [error, setError] = useState('');
  const [fullOnPhone, setFullOnPhone] = useState(false);
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const { isEnabled } = useFeatures();
  const { data: islamic } = useIslamicToday(isEnabled('islamicLife'));
  useEffect(() => { dashboardApi.getOverview().then(setOverview).catch(() => setOverview(null)); }, []);

  useEffect(() => {
    let active = true; setLoading(true); setError('');
    dashboardApi
      .getSummary(filter)
      .then((res) => {
        if (!active) return;
        setData(res);
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err.response?.data?.message || t('Unable to load dashboard'));
        console.error('Failed to load dashboard:', err);
        setLoading(false);
      });
    return () => {active=false;};
  }, [filter.mode,filter.start,filter.end]);

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-emerald-600"></div>
      </div>
    );
  }

  const counts = data?.counts || {};
  const finances = data?.finances || {};
  const attendance = data?.attendance || {};
  const classesDistribution = data?.classesDistribution || [];
  const recentPayments = data?.recentPayments || [];

  return (
    <>
    {/* Phone: a short home (today's collections, round shortcuts, latest payments); the full board stays one tap away. */}
    <MobileHome data={filter.mode === 'today' ? data : null} />
    {islamic && isEnabled('islamicLife') && !fullOnPhone && <div className="mt-3 md:hidden"><PrayerBand data={islamic} compact /></div>}
    {!fullOnPhone && <button type="button" onClick={() => setFullOnPhone(true)} className="mx-auto mt-4 block rounded-full border border-emerald-200 bg-white px-5 py-2.5 text-sm font-semibold text-emerald-800 md:hidden">{t('Voir le tableau de bord complet')}</button>}
    <div className={`space-y-6 ${fullOnPhone ? 'mt-4 md:mt-0' : 'hidden md:block'}`}>
      {/* Welcome Banner */}
      <div className="bg-gradient-to-r from-emerald-700 via-teal-700 to-slate-900 rounded-2xl p-4 md:p-6 text-white shadow-lg relative overflow-hidden">
        <div className="relative z-10 max-w-2xl">
          <div className="inline-flex items-center space-x-2 bg-emerald-500/20 backdrop-blur-md px-3 py-1 rounded-full text-xs font-semibold text-emerald-200 mb-3 hidden md:inline-flex border border-emerald-400/30">
            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
            <span>{t("Integrated and Secure School Management")}</span>
          </div>
          <h2 className="text-xl md:text-2xl font-bold tracking-tight">
            {t("Welcome to the As Sakina School portal")}</h2>
          <p className="hidden md:block text-emerald-100 text-sm mt-1">
            {t("Current school year:")}<span className="font-semibold text-white">{data?.academicYear}</span>{t(". Track enrollment, billing, grades, and attendance in real time.")}</p>
        </div>
      </div>

      {islamic && isEnabled('islamicLife') && <PrayerBand data={islamic} compact />}
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"><h3 className="font-bold">{t('Encaissements nets')}</h3><p className="text-xs text-slate-500">{t('Payment dates follow Dakar time. Amounts due are not receipts.')}</p><div className="flex flex-wrap gap-3"><label>{t('Period')}<select className="ml-2 rounded-lg border p-2" value={filter.mode} onChange={e=>setFilter({...filter,mode:e.target.value})}><option value="today">{t('Today')}</option><option value="date">{t('Specific date')}</option><option value="range">{t('Date range')}</option><option value="all">{t('All / global')}</option></select></label>{['date','range'].includes(filter.mode)&&<label>{t('Start date')}<input className="ml-2 rounded-lg border p-2" type="date" value={filter.start} onChange={e=>setFilter({...filter,start:e.target.value})}/></label>}{filter.mode==='range'&&<label>{t('End date')}<input className="ml-2 rounded-lg border p-2" type="date" value={filter.end} onChange={e=>setFilter({...filter,end:e.target.value})}/></label>}</div>{loading&&<p aria-live="polite" className="text-sm">{t('Loading…')}</p>}{error&&<p role="alert" className="text-rose-700">{error}</p>}<div className="flex flex-wrap gap-4 text-sm">{Object.entries(data?.collection?.byCategory || {}).map(([category,total])=><p key={category}><span className="font-semibold">{t(category)}</span> : {Number(total).toLocaleString(locale())} FCFA</p>)}</div><p className="text-xs text-slate-500">{t('Global collected')}: {(finances.totalCollected || 0).toLocaleString(locale())} FCFA · {t('Payments in selected period')}: {data?.collection?.count || 0}</p></section>
      <p className="text-sm text-slate-600">{t('Sur la période sélectionnée')} · {t('Encaissements bruts')} : {(data?.collection?.gross || 0).toLocaleString(locale())} F CFA · {t('Remboursements')} : {(data?.collection?.refunds || 0).toLocaleString(locale())} F CFA</p>
      {/* KPI Cards */}
      <div className="mobile-dashboard-kpis grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-5">
        {/* Students */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs hover:shadow-md transition">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase text-slate-400 tracking-wider">{t("Total Students")}</span>
            <div className="w-10 h-10 rounded-lg bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-3xl font-bold text-slate-800">{counts.totalStudents || 0}</div>
            <div className="flex items-center space-x-2 text-xs text-slate-500 mt-1">
              <span>👦 {counts.maleStudents || 0} {t("Boys")}</span>
              <span>•</span>
              <span>👧 {counts.femaleStudents || 0} {t("Girls")}</span>
            </div>
          </div>
        </div>

        {/* Recouvrement Financier */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs hover:shadow-md transition">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase text-slate-400 tracking-wider">{t("Actual receipts")}</span>
            <div className="w-10 h-10 rounded-lg bg-teal-50 text-teal-600 flex items-center justify-center">
              <CreditCard className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-3xl font-bold text-slate-800">
              {(data?.collection?.total || 0).toLocaleString(locale())} <span className="text-sm font-normal text-slate-400">{t("FCFA")}</span>
            </div>
            <div className="flex items-center space-x-1.5 text-xs text-emerald-600 font-medium mt-1">
              <TrendingUp className="w-3.5 h-3.5" />
              <span>{t("Taux de recouvrement :")}{finances.recoveryRate || 0}%</span>
            </div>
            {overview && overview.monthly.length > 1 && <div className="mt-2"><Sparkline values={overview.monthly.map(m => m.amount)} label={t('Encaissements nets par mois')} /></div>}
          </div>
        </div>

        {/* Outstanding Balance */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs hover:shadow-md transition">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase text-slate-400 tracking-wider">{t("Balance due")}</span>
            <div className="w-10 h-10 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
              <AlertCircle className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-3xl font-bold text-slate-800">
              {(finances.totalBalance || 0).toLocaleString()} <span className="text-sm font-normal text-slate-400">{t("FCFA")}</span>
            </div>
            <div className="text-xs text-amber-600 font-medium mt-1">
              {finances.unpaidInvoicesCount || 0} {t("invoices with an outstanding balance")}</div>
          </div>
        </div>

        {/* Taux d'assiduité */}
        <div className="bg-white rounded-xl p-5 border border-slate-200 shadow-xs hover:shadow-md transition">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase text-slate-400 tracking-wider">{t("Today's attendance")}</span>
            <div className="w-10 h-10 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <CalendarCheck className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3">
            <div className="text-3xl font-bold text-slate-800">{attendance.rate || 96}%</div>
            <div className="flex items-center space-x-1 text-xs text-slate-500 mt-1">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
              <span>{t("Today's attendance recorded")}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Trend and follow-ups: the same net collections as above, month by month and day by day. */}
      {overview && <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-2">
          <h3 className="text-base font-bold text-slate-800">{t('Encaissements nets par mois')}</h3>
          <p className="mb-3 text-xs text-slate-500">{t('Année scolaire en cours, remboursements déduits. Survolez la courbe pour voir chaque mois.')}</p>
          <MonthlyAreaChart data={overview.monthly} />
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="mb-4 text-base font-bold text-slate-800">{t('Élèves par cycle')}</h3>
          <Donut centerLabel={t('Inscrits')} parts={[{ label: t('Maternelle'), value: overview.cycles.preschool, color: SERIES.green }, { label: t('Élémentaire'), value: overview.cycles.elementary, color: SERIES.blue }, ...(overview.cycles.other ? [{ label: t('Autres programmes'), value: overview.cycles.other, color: SERIES.amber }] : [])]} />
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="text-base font-bold capitalize text-slate-800">{monthLabel(overview.today.slice(0, 7), true)}</h3>
          <p className="mb-3 text-xs text-slate-500">{t('Ce mois : {0}', [fcfa(overview.daily.reduce((sum, d) => sum + d.amount, 0))])}</p>
          <CollectionCalendar days={overview.daily} today={overview.today} />
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="mb-3 text-base font-bold text-slate-800">{t('À suivre')}</h3>
          <ul className="space-y-2 text-sm">
            <li><Link to="/finances" className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 p-3 hover:bg-slate-50"><span className="flex items-center gap-2 text-slate-700"><Clock className="h-4 w-4 text-amber-600" />{t('Factures échues non soldées')}</span><span className="font-bold text-slate-900">{overview.followUps.overdueInvoices}</span></Link></li>
            <li><Link to="/attendance" className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 p-3 hover:bg-slate-50"><span className="flex items-center gap-2 text-slate-700"><CalendarCheck className="h-4 w-4 text-emerald-600" />{t('Appel du jour')}</span><span className="text-end text-slate-900">{overview.attendanceToday.marked ? t('{0} présents · {1} absents · {2} en retard', [overview.attendanceToday.present, overview.attendanceToday.absent, overview.attendanceToday.late]) : t('Pas encore fait')}</span></Link></li>
          </ul>
        </section>
        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h3 className="mb-3 text-base font-bold text-slate-800">{t('Plus gros soldes à recouvrer')}</h3>
          {!overview.topBalances.length ? <p className="text-sm text-slate-500">{t('Aucun solde en attente.')}</p> : <ul className="divide-y divide-slate-100 text-sm">{overview.topBalances.map(row => <li key={row.studentId} className="flex items-center justify-between gap-3 py-2">
            <span className="min-w-0"><span className="block truncate font-medium text-slate-800">{row.name}</span><span className="block truncate text-xs text-slate-500">{[row.matricule, row.classroom].filter(Boolean).join(' · ')}</span></span>
            <span className="shrink-0 font-semibold text-amber-700" style={{ fontVariantNumeric: 'tabular-nums' }}>{fcfa(row.balance)}</span></li>)}</ul>}
        </section>
      </div>}

      {/* Grid: Classes breakdown & Recent Payments */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Classes & Occupancy */}
        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-5 shadow-xs">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-bold text-base text-slate-800">{t("Students by class")}</h3>
              <p className="text-xs text-slate-400">{t("Class occupancy rates (CI to CM2)")}</p>
            </div>
            <span className="text-xs font-semibold bg-slate-100 text-slate-600 px-2.5 py-1 rounded-md">
              {classesDistribution.length} {t("Classes")}</span>
          </div>

          <div className="space-y-4">
            {classesDistribution.map((c: any) => (
              <div key={c.id} className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span className="text-slate-700 font-semibold">{c.name}</span>
                  <span className="text-slate-500">
                    <span className="text-emerald-700 font-bold">{c.studentsCount}</span> / {c.capacity} {t("students (")}{c.occupancyRate}%)
                  </span>
                </div>
                <div className="w-full bg-slate-100 h-2.5 rounded-full overflow-hidden">
                  <div
                    className="bg-emerald-600 h-full rounded-full transition-all duration-500"
                    style={{ width: `${Math.min(c.occupancyRate, 100)}%` }}
                  ></div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Derniers règlements reçus */}
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold text-base text-slate-800">{t("Derniers Encaissements")}</h3>
            <span className="text-xs text-slate-400">{t("Recent receipts")}</span>
          </div>

          <div className="flex-1 space-y-3">
            {recentPayments.length === 0 ? (
              <div className="text-center py-8 text-xs text-slate-400">{t("No recent payments")}</div>
            ) : (
              recentPayments.map((p: any) => (
                <div key={p.id} className="flex items-center justify-between p-3 rounded-lg bg-slate-50 border border-slate-100">
                  <div className="flex items-center space-x-3">
                    <div className="w-8 h-8 rounded-lg bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold text-xs">
                      {p.paymentMethod?.[0] || 'C'}
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-800">
                        {p.invoice?.student ? `${p.invoice.student.firstName} ${p.invoice.student.lastName}` : t("Student")}
                      </p>
                      <p className="text-[11px] text-slate-400">{p.paymentNumber} • {p.paymentMethod}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-bold text-emerald-600">+{p.amount.toLocaleString()} {t("F")}</p>
                    <p className="text-[10px] text-slate-400">
                      {new Date(p.paymentDate).toLocaleDateString(locale())}
                    </p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
    </>
  );
};
