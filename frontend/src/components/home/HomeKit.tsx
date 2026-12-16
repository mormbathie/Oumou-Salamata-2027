import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight, MoreHorizontal } from 'lucide-react';
import { t } from '../../i18n/index';
import { useAuth } from '../../auth/AuthContext';
import { useFeatures } from '../../auth/FeaturesContext';

// Building blocks of the phone homes: a green band, a card over it, round shortcuts and a short list.

export type Shortcut = { to: string; label: string; icon: React.ElementType; tone: string; roles?: string[]; feature?: string };

export const greeting = () => { const hour = new Date().getHours(); return hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir'; };

/** Green band under the green top bar: greeting, a chip, then a big title and a line. */
export const HomeBand: React.FC<{ chip?: React.ReactNode; label?: string; title: React.ReactNode; line?: React.ReactNode; tall?: boolean }> = ({ chip, label, title, line, tall }) => {
  const { user } = useAuth();
  return (
    <section className={`relative bg-gradient-to-b from-emerald-700 to-emerald-600 px-5 pt-5 text-white ${tall ? 'pb-28' : 'pb-16'}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="truncate text-sm text-emerald-100">{t(greeting())}, <span className="font-semibold text-white">{user?.firstName || user?.username}</span></p>
        {chip && <span className="shrink-0 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold">{chip}</span>}
      </div>
      {label && <p className="mt-5 text-center text-xs font-medium uppercase tracking-wider text-emerald-100">{label}</p>}
      <div className={`${label ? 'mt-1' : 'mt-5'} text-center text-3xl font-black tracking-tight`}>{title}</div>
      {line && <p className="mt-1 text-center text-xs text-emerald-100">{line}</p>}
    </section>
  );
};

/** White card lifted over the band. */
export const HomeCard: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <section className={`relative z-10 mx-4 -mt-10 rounded-3xl bg-white shadow-lg shadow-emerald-900/10 ${className}`}>{children}</section>
);

/** Round shortcuts, four per row, only those the account may open; the last one opens every module. */
export const RoundShortcuts: React.FC<{ items: Shortcut[] }> = ({ items }) => {
  const { hasRole } = useAuth();
  const { isEnabled } = useFeatures();
  const shown = items.filter(item => (!item.roles || hasRole(item.roles)) && (!item.feature || isEnabled(item.feature))).slice(0, 7);
  return (
    <section className="grid grid-cols-4 gap-y-5 bg-white px-3 pb-6 pt-7">
      {shown.map(item => { const Icon = item.icon; return (
        <Link key={item.to + item.label} to={item.to} className="flex flex-col items-center gap-2 text-center transition active:scale-95">
          <span className={`flex h-14 w-14 items-center justify-center rounded-full ${item.tone}`}><Icon className="h-7 w-7" strokeWidth={1.9} /></span>
          <span className="text-xs font-semibold leading-tight text-slate-700">{t(item.label)}</span>
        </Link>
      ); })}
      <button type="button" onClick={() => window.dispatchEvent(new Event('open-mobile-menu'))} className="flex flex-col items-center gap-2 transition active:scale-95">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-600"><MoreHorizontal className="h-7 w-7" /></span>
        <span className="text-xs font-semibold text-slate-700">{t('Plus')}</span>
      </button>
    </section>
  );
};

export type HomeRow = { key: string; title: React.ReactNode; subtitle?: React.ReactNode; right?: React.ReactNode; to?: string; onClick?: () => void };

/** A short list like a statement: title in green, a grey line under it, a value on the right. */
export const HomeList: React.FC<{ title: string; more?: string; rows: HomeRow[]; empty: string; last?: boolean }> = ({ title, more, rows, empty, last = true }) => (
  <section className={`mt-2 bg-white px-5 pt-4 ${last ? 'pb-24' : 'pb-4'}`}>
    <div className="mb-1 flex items-center justify-between">
      <h2 className="text-sm font-bold text-slate-900">{t(title)}</h2>
      {more && <Link to={more} className="flex items-center text-xs font-semibold text-emerald-700">{t('Tout voir')}<ChevronRight className="h-4 w-4" /></Link>}
    </div>
    {rows.length === 0 && <p className="py-6 text-center text-sm text-slate-400">{t(empty)}</p>}
    <ul className="divide-y divide-slate-100">
      {rows.map(row => {
        const body = <><div className="min-w-0"><p className="truncate text-[15px] font-semibold text-emerald-900">{row.title}</p>{row.subtitle && <p className="truncate text-xs text-slate-500">{row.subtitle}</p>}</div>{row.right && <div className="shrink-0 text-end text-sm font-bold text-emerald-700">{row.right}</div>}</>;
        return <li key={row.key}>{row.onClick ? <button type="button" onClick={row.onClick} className="flex w-full items-start justify-between gap-3 py-3 text-start active:bg-slate-50">{body}</button> : row.to ? <Link to={row.to} className="flex items-start justify-between gap-3 py-3">{body}</Link> : <div className="flex items-start justify-between gap-3 py-3">{body}</div>}</li>;
      })}
    </ul>
  </section>
);
