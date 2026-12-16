import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, EyeOff, MoreHorizontal, UserPlus, ReceiptText, ScanQrCode, ClipboardCheck, BookOpenCheck, PiggyBank, Wallet, BadgePercent, Banknote, ChevronRight } from 'lucide-react';
import { t, locale } from '../../i18n/index';
import { useAuth } from '../../auth/AuthContext';
import { useFeatures } from '../../auth/FeaturesContext';
import { school } from '../../config/school';
import { TransactionDetail, methodLabel } from '../home/TransactionDetail';

type Shortcut = { to: string; label: string; icon: React.ElementType; tone: string; roles: string[]; feature?: string };

// The most used actions, as big round buttons; "Plus" opens every module.
const SHORTCUTS: Shortcut[] = [
  { to: '/students?new=1', label: 'Inscrire', icon: UserPlus, tone: 'bg-emerald-100 text-emerald-700', roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
  { to: '/finances', label: 'Paiements', icon: ReceiptText, tone: 'bg-amber-100 text-amber-700', roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
  { to: '/attendance/scan', label: 'Scanner', icon: ScanQrCode, tone: 'bg-sky-100 text-sky-700', roles: ['ADMIN', 'DIRECTEUR'], feature: 'attendance' },
  { to: '/attendance', label: 'Présences', icon: ClipboardCheck, tone: 'bg-cyan-100 text-cyan-700', roles: ['ADMIN', 'DIRECTEUR'], feature: 'attendance' },
  { to: '/monthly-report', label: 'Bilan', icon: PiggyBank, tone: 'bg-teal-100 text-teal-700', roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
  { to: '/cashbook', label: 'Dépenses', icon: Wallet, tone: 'bg-lime-100 text-lime-700', roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
  { to: '/grades', label: 'Notes', icon: BookOpenCheck, tone: 'bg-violet-100 text-violet-700', roles: ['ADMIN', 'DIRECTEUR'], feature: 'grades' },
  { to: '/salaries', label: 'Salaires', icon: Banknote, tone: 'bg-orange-100 text-orange-700', roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
  { to: '/discounts', label: 'Réductions', icon: BadgePercent, tone: 'bg-rose-100 text-rose-700', roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
];

const HIDE_KEY = 'school_hide_amounts';
const money = (value: number, hidden: boolean) => hidden ? '•••••' : `${Math.round(value || 0).toLocaleString(locale())} F`;

/** Phone home: today's collections in big, the main actions as round buttons, then the latest payments. */
export const MobileHome: React.FC<{ data: any; yearName?: string }> = ({ data, yearName }) => {
  const { user, hasRole } = useAuth();
  const { isEnabled } = useFeatures();
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; } });
  const [open, setOpen] = useState<any>(null);
  const toggle = () => setHidden(value => { try { localStorage.setItem(HIDE_KEY, value ? '0' : '1'); } catch { /* optional */ } return !value; });
  const shortcuts = SHORTCUTS.filter(item => hasRole(item.roles) && (!item.feature || isEnabled(item.feature))).slice(0, 7);
  const today = data?.collection?.mode === 'today' ? data.collection : null;
  const finances = data?.finances || {};
  const counts = data?.counts || {};
  const payments: any[] = (data?.recentPayments || []).slice(0, 6);
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir';

  return (
    <div className="-m-4 md:hidden">
      {/* Big band: greeting and today's collections */}
      <section className="relative bg-gradient-to-b from-emerald-700 to-emerald-600 px-5 pb-16 pt-5 text-white">
        <div className="flex items-center justify-between">
          <p className="text-sm text-emerald-100">{t(hello)}, <span className="font-semibold text-white">{user?.firstName || user?.username}</span></p>
          <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">{yearName || data?.academicYear || school.year}</span>
        </div>
        <p className="mt-5 text-center text-xs font-medium uppercase tracking-wider text-emerald-100">{t('Encaissé aujourd’hui')}</p>
        <button type="button" onClick={toggle} aria-label={t(hidden ? 'Afficher les montants' : 'Masquer les montants')} className="mx-auto mt-1 flex items-center gap-2">
          <span className="text-4xl font-black tracking-tight">{money(today?.total ?? 0, hidden)}</span>
          {hidden ? <EyeOff className="h-6 w-6 text-emerald-100" /> : <Eye className="h-6 w-6 text-emerald-100" />}
        </button>
        <p className="mt-1 text-center text-xs text-emerald-100">{t('{0} paiement(s) aujourd’hui', [today?.count ?? 0])}</p>
      </section>

      {/* Card over the band: the three figures to watch */}
      <section className="relative z-10 mx-4 -mt-10 grid grid-cols-3 divide-x divide-slate-100 rounded-2xl bg-white py-4 text-center shadow-lg shadow-emerald-900/10">
        <Link to="/students" className="px-1"><p className="text-xl font-black text-slate-900">{counts.totalStudents ?? 0}</p><p className="text-[11px] text-slate-500">{t('Élèves')}</p></Link>
        <Link to="/finances" className="px-1"><p className="text-xl font-black text-rose-600">{hidden ? '•••' : `${Math.round((finances.totalBalance || 0) / 1000).toLocaleString(locale())}k`}</p><p className="text-[11px] text-slate-500">{t('Reste à payer')}</p></Link>
        <Link to="/attendance" className="px-1"><p className="text-xl font-black text-emerald-700">{data?.attendance?.totalMarked ? `${data.attendance.rate}%` : '—'}</p><p className="text-[11px] text-slate-500">{t('Présence')}</p></Link>
      </section>

      {/* Round shortcuts */}
      <section className="grid grid-cols-4 gap-y-5 bg-white px-3 pb-6 pt-7">
        {shortcuts.map(item => { const Icon = item.icon; return (
          <Link key={item.to} to={item.to} className="flex flex-col items-center gap-2 active:scale-95 transition">
            <span className={`flex h-14 w-14 items-center justify-center rounded-full ${item.tone}`}><Icon className="h-7 w-7" strokeWidth={1.9} /></span>
            <span className="text-xs font-semibold text-slate-700">{t(item.label)}</span>
          </Link>
        ); })}
        <button type="button" onClick={() => window.dispatchEvent(new Event('open-mobile-menu'))} className="flex flex-col items-center gap-2 active:scale-95 transition">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-600"><MoreHorizontal className="h-7 w-7" /></span>
          <span className="text-xs font-semibold text-slate-700">{t('Plus')}</span>
        </button>
      </section>

      {/* Latest payments, like a statement */}
      <section className="mt-2 bg-white px-5 pb-24 pt-4">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900">{t('Derniers paiements')}</h2>
          <Link to="/payments-history" className="flex items-center text-xs font-semibold text-emerald-700">{t('Tout voir')}<ChevronRight className="h-4 w-4" /></Link>
        </div>
        {payments.length === 0 && <p className="py-6 text-center text-sm text-slate-400">{t('No recent payments')}</p>}
        <ul className="divide-y divide-slate-100">
          {payments.map(p => (
            <li key={p.id}><button type="button" onClick={() => setOpen(p)} className="flex w-full items-start justify-between gap-3 py-3 text-start active:bg-slate-50">
              <div className="min-w-0">
                <p className="truncate text-[15px] font-semibold text-emerald-900">{p.invoice?.student ? `${p.invoice.student.firstName} ${p.invoice.student.lastName}` : t('Student')}</p>
                <p className="truncate text-xs text-slate-500">{new Date(p.paymentDate).toLocaleDateString(locale(), { day: 'numeric', month: 'long' })} · {methodLabel(p.paymentMethod)}{p.invoice?.title ? ` · ${p.invoice.title}` : ''}</p>
              </div>
              <p className="shrink-0 text-[15px] font-bold text-emerald-700">{hidden ? '•••' : `+${Number(p.amount).toLocaleString(locale())} F`}</p>
            </button></li>
          ))}
        </ul>
      </section>
      {open && <TransactionDetail transaction={{ kind: 'payment', payment: open }} onClose={() => setOpen(null)} />}
    </div>
  );
};
