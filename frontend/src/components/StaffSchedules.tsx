import { useCallback, useEffect, useState } from 'react';
import { staffAttendanceApi } from '../services/api';
import { roleLabel, t } from '../i18n';
import { WEEK } from '../utils/week';

type Days = Record<string, { start: string }>;
const errorMessage = (error: any) => error.response?.data?.message || error.message || t('An error occurred.');

/** The school calendar as a week, to start a personal week from it. */
const schoolWeek = (settings: { restDays: string; startTime: string }): Days => {
  const rest = String(settings.restDays || '').split(',').filter(Boolean).map(Number);
  return Object.fromEntries(WEEK.filter(w => !rest.includes(w.day)).map(w => [String(w.day), { start: settings.startTime }]));
};

/**
 * Each staff member's working week: the days they come (Saturday included for those who do) and the arrival
 * time of each day. Without a personal week, the school calendar applies. A day outside the week is never
 * refused at the door: the arrival is kept and marked « hors emploi du temps ».
 */
export function StaffSchedules({ onSaved }: { onSaved?: () => void }) {
  const [data, setData] = useState<any>(null);
  const [drafts, setDrafts] = useState<Record<string, Days>>({});
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try { setData(await staffAttendanceApi.schedules()); setDrafts({}); }
    catch (err) { setError(errorMessage(err)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!data) return null;

  const current = (person: any): Days | null => drafts[person.id] || person.schedule?.days || null;
  const edit = (person: any, change: (days: Days) => Days) => setDrafts(all => ({ ...all, [person.id]: change({ ...(current(person) || schoolWeek(data.settings)) }) }));
  const toggle = (person: any, day: number) => edit(person, days => {
    if (days[String(day)]) delete days[String(day)]; else days[String(day)] = { start: data.settings.startTime };
    return days;
  });
  const run = async (person: any, action: () => Promise<unknown>, done: string) => {
    setBusy(person.id); setError(''); setMessage('');
    try { await action(); setMessage(`${person.firstName} ${person.lastName} · ${t(done)}`); await load(); onSaved?.(); }
    catch (err) { setError(errorMessage(err)); }
    finally { setBusy(''); }
  };
  const shown = data.staff.filter((p: any) => `${p.firstName} ${p.lastName}`.toLowerCase().includes(filter.trim().toLowerCase()));

  return <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
    <h3 className="font-bold">{t('Emploi du temps et disponibilités du personnel')}</h3>
    <p className="mt-1 text-sm text-slate-600">{t('Cochez les jours où chacun vient et son heure d’arrivée ce jour-là (le retard est compté à partir de cette heure). Sans semaine personnelle, le calendrier de l’école s’applique. Un jour non coché n’est pas compté comme absence ; si la personne vient quand même, son pointage est accepté et noté « hors emploi du temps ».')}</p>
    {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {message && <p role="status" className="mt-3 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    <input value={filter} onChange={e => setFilter(e.target.value)} placeholder={t('Rechercher une personne')} className="mt-3 w-full rounded-lg border p-2 sm:w-72" />
    <div className="mt-3 space-y-3">
      {shown.map((person: any) => {
        const fromTimetable: Days | null = person.timetable || null;
        const days = current(person), personal = Boolean(days), dirty = Boolean(drafts[person.id]);
        const week = fromTimetable || days || schoolWeek(data.settings);
        return <div key={person.id} className={`rounded-xl border p-3 ${dirty ? 'border-amber-300 bg-amber-50/40' : ''}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><p className="font-semibold">{person.firstName} {person.lastName}</p><p className="text-xs text-slate-500">{person.roles.map(roleLabel).join(' · ')} · {fromTimetable ? t('Emploi du temps des classes') : personal ? t('Semaine personnelle') : t('Calendrier de l’école')}{person.schedule?.updatedByName && !dirty ? ` · ${t('par')} ${person.schedule.updatedByName}` : ''}</p></div>
            {fromTimetable ? <p className="max-w-xs text-xs text-slate-500">{t('Jours de cours et heure du premier cours, tirés des emplois du temps des classes. Modifiez-les dans « Emplois du temps ».')}</p> : <div className="flex flex-wrap gap-2">
              {dirty && <button disabled={busy === person.id} onClick={() => setDrafts(all => { const next = { ...all }; delete next[person.id]; return next; })} className="rounded-lg border px-3 py-1.5 text-sm">{t('Annuler')}</button>}
              {dirty && <button disabled={busy === person.id} onClick={() => void run(person, () => staffAttendanceApi.setSchedule(person.id, drafts[person.id]), 'Emploi du temps enregistré.')} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-sm font-semibold text-white">{t('Enregistrer')}</button>}
              {person.schedule && !dirty && <button disabled={busy === person.id} onClick={() => { if (window.confirm(t('Revenir au calendrier de l’école pour {0} ?', [`${person.firstName} ${person.lastName}`]))) void run(person, () => staffAttendanceApi.clearSchedule(person.id), 'Calendrier de l’école rétabli.'); }} className="rounded-lg border px-3 py-1.5 text-sm text-slate-600">{t('Calendrier de l’école')}</button>}
            </div>}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {WEEK.map(w => {
              const entry = week[String(w.day)];
              return <div key={w.day} className={`rounded-lg border p-2 text-sm ${entry ? 'border-emerald-300 bg-emerald-50' : 'bg-slate-50 text-slate-400'}`}>
                <label className="flex items-center justify-between gap-2 font-medium"><span>{t(w.long)}</span><input type="checkbox" disabled={Boolean(fromTimetable)} checked={Boolean(entry)} onChange={() => toggle(person, w.day)} aria-label={`${t(w.long)} · ${person.firstName} ${person.lastName}`} /></label>
                {entry && fromTimetable ? <p className="mt-1 py-1 text-xs font-semibold">{entry.start}</p> : entry ? <input type="time" value={entry.start} onChange={e => edit(person, d => ({ ...d, [String(w.day)]: { start: e.target.value } }))} className="mt-1 w-full rounded border bg-white p-1" aria-label={`${t('Arrivée')} ${t(w.long)}`} /> : <p className="mt-1 py-1 text-xs">{t('Repos')}</p>}
              </div>;
            })}
          </div>
        </div>;
      })}
      {!shown.length && <p className="text-sm text-slate-500">{t('Aucun membre du personnel.')}</p>}
    </div>
  </section>;
}
