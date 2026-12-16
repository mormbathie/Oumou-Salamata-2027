import React, { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { t, locale } from '../../i18n/index';

const ZONE = 'Africa/Dakar';
/** Calendar day of a date at the school (yyyy-mm-dd). */
export const dakarDay = (value: string | Date) => new Date(value).toLocaleDateString('en-CA', { timeZone: ZONE });
export const dakarTime = (value: string) => new Date(value).toLocaleTimeString(locale(), { timeZone: ZONE, hour: '2-digit', minute: '2-digit' });

/** « Aujourd'hui », « Hier », then « Lundi 14 décembre ». */
export const dayTitle = (day: string) => {
  const today = dakarDay(new Date());
  const yesterday = dakarDay(new Date(Date.now() - 86400000));
  if (day === today) return t('Aujourd’hui');
  if (day === yesterday) return t('Hier');
  const text = new Date(`${day}T12:00:00Z`).toLocaleDateString(locale(), { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) });
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Rows grouped by day, in the order they come. */
export function byDay<T>(rows: T[], dateOf: (row: T) => string) {
  const groups: { day: string; rows: T[] }[] = [];
  for (const row of rows) {
    const day = dakarDay(dateOf(row));
    const last = groups[groups.length - 1];
    if (last?.day === day) last.rows.push(row); else groups.push({ day, rows: [row] });
  }
  return groups;
}

export const HIDE_KEY = 'school_hide_amounts';
export const readHidden = () => { try { return localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; } };
export const saveHidden = (hidden: boolean) => { try { localStorage.setItem(HIDE_KEY, hidden ? '1' : '0'); } catch { /* optional */ } };

/** Round back button to the home, the title, and the eye that hides amounts. */
export const HistoryHeader: React.FC<{ title: string; hidden: boolean; onToggle: () => void; back?: string }> = ({ title, hidden, onToggle, back = '/' }) => {
  const navigate = useNavigate();
  return (
    <header className="flex items-center gap-3 py-2">
      <button type="button" onClick={() => navigate(back)} aria-label={t('Retour')} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-slate-800 shadow-sm active:scale-95"><ArrowLeft className="h-5 w-5" /></button>
      <h1 className="min-w-0 flex-1 truncate text-lg font-bold text-slate-900">{t(title)}</h1>
      <button type="button" onClick={onToggle} aria-label={t(hidden ? 'Afficher les montants' : 'Masquer les montants')} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-slate-700 shadow-sm active:scale-95">{hidden ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}</button>
    </header>
  );
};

/** Calls `more` when the bottom of the list comes near, with a button as a fallback. */
export const LoadMore: React.FC<{ more: () => void; hasMore: boolean; loading: boolean; end: string }> = ({ more, hasMore, loading, end }) => {
  const sentinel = useRef<HTMLDivElement>(null);
  const latest = useRef(more); latest.current = more;
  useEffect(() => {
    const element = sentinel.current;
    if (!element || !hasMore || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) latest.current(); }, { rootMargin: '400px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasMore]);
  return (
    <div ref={sentinel} className="py-6 text-center">
      {hasMore
        ? <button type="button" disabled={loading} onClick={more} className="rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-emerald-700 shadow-sm disabled:opacity-60">{t(loading ? 'Chargement…' : 'Voir plus')}</button>
        : <p className="text-sm text-slate-400">{t(end)}</p>}
    </div>
  );
};
