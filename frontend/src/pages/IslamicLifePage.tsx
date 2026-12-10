import { useEffect, useMemo, useState } from 'react';
import { CalendarPlus, CalendarX2, Moon, Printer, Settings2 } from 'lucide-react';
import { islamicApi, staffAttendanceApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { AdhanToggle, HadithCard, PrayerBand, VerseCard, prayerTime, resetIslamicToday, useIslamicToday } from '../components/islamic/IslamicWidgets';
import { escapeHtml, printSchoolDocument } from '../utils/schoolDocuments';
import { t, locale } from '../i18n/index';

const card = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';
const COLUMNS: [string, string][] = [['fajr', 'Fajr'], ['sunrise', 'Lever'], ['dhuhr', 'Dhuhr'], ['asr', 'Asr'], ['maghrib', 'Maghrib'], ['isha', 'Isha']];
const longDate = (day: string) => new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
const shortDate = (day: string) => new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`));
const monthTitle = (month: string) => new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-15T12:00:00Z`));
const errorText = (e: any, fallback: string) => { const message = e?.response?.data?.message; return (Array.isArray(message) ? message.join(' ') : message) || fallback; };

/** Hijri date, prayer times, verse and hadith of the day, and the Islamic events of the school year. */
export function IslamicLifePage() {
  const { hasRole } = useAuth();
  const canManage = hasRole(['ADMIN', 'DIRECTEUR']);
  const { data: today, failed } = useIslamicToday();
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [timetable, setTimetable] = useState<any>(null);
  const [events, setEvents] = useState<any>(null);
  const [dates, setDates] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => { islamicApi.prayerTimes(month).then(setTimetable).catch(() => setTimetable(null)); }, [month]);
  const loadEvents = () => canManage || hasRole(['COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'OUSTAZ'])
    ? islamicApi.events().then(result => { setEvents(result); setDates({}); }).catch(() => setEvents(null)) : Promise.resolve();
  useEffect(() => { void loadEvents(); }, []);

  const addHoliday = async (event: any) => {
    const date = dates[event.key + event.date] || event.date;
    setBusy(event.key); setError(''); setNotice('');
    try {
      await staffAttendanceApi.addHoliday(date, event.name);
      setNotice(t('« {0} » ajouté aux jours fériés le {1}.', [event.name, longDate(date)]));
      await loadEvents();
    } catch (e) { setError(errorText(e, t('Impossible d’ajouter le jour férié.'))); } finally { setBusy(''); }
  };
  const removeHoliday = async (holiday: any) => {
    if (!window.confirm(t('Retirer « {0} » du {1} des jours fériés ?', [holiday.name, longDate(holiday.date)]))) return;
    setBusy(holiday.id); setError(''); setNotice('');
    try { await staffAttendanceApi.removeHoliday(holiday.id); await loadEvents(); } catch (e) { setError(errorText(e, t('Impossible de retirer le jour férié.'))); } finally { setBusy(''); }
  };
  const changeAdjustment = async (value: number) => {
    setBusy('adjustment'); setError(''); setNotice('');
    try {
      const result = await islamicApi.setAdjustment(value);
      resetIslamicToday();
      setNotice(t('Calendrier hégirien recalé : aujourd’hui est le {0}.', [result.hijri.label]));
      await Promise.all([loadEvents(), islamicApi.prayerTimes(month).then(setTimetable)]);
    } catch (e) { setError(errorText(e, t('Impossible d’enregistrer le décalage.'))); } finally { setBusy(''); }
  };

  const todayKey = today?.date;
  const columnLabel = (label: string) => label === 'Lever' ? t('Lever') : label;
  const printTimetable = () => {
    if (!timetable) return;
    const rows = timetable.days.map((day: any) => `<tr${day.date === todayKey ? ' style="background:#ecfdf5"' : ''}><td>${escapeHtml(shortDate(day.date))}</td><td>${escapeHtml(day.hijri.label)}</td>${COLUMNS.map(([key]) => `<td style="text-align:center">${prayerTime(day.times[key])}</td>`).join('')}</tr>`).join('');
    printSchoolDocument(`${t('Horaires de prière')} — ${monthTitle(timetable.month)}`, `<p>${escapeHtml(timetable.location.city)} · ${escapeHtml(t('méthode de la Ligue islamique mondiale, Asr selon l’école malikite.'))}</p><table><thead><tr><th>${escapeHtml(t('Jour'))}</th><th>${escapeHtml(t('Date hégirienne'))}</th>${COLUMNS.map(([, label]) => `<th>${escapeHtml(columnLabel(label))}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`);
  };

  const upcoming = useMemo(() => (events?.events || []).map((event: any) => ({ ...event, past: todayKey ? event.date < todayKey : false })), [events, todayKey]);

  return <div className="mx-auto max-w-7xl space-y-5">
    <div>
      <h2 className="flex items-center gap-2 text-2xl font-bold text-slate-900"><Moon className="h-7 w-7 text-emerald-700" />{t('Vie islamique')}</h2>
      <p className="mt-1 text-sm text-slate-500">{t('Date hégirienne, heures de prière à {0}, verset et hadith du jour, et fêtes islamiques de l’année scolaire.', [today?.location.city || 'Dakar'])}</p>
    </div>

    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    {failed && !today && <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">{t('Les informations du jour sont momentanément indisponibles.')}</p>}

    {today && <PrayerBand data={today} />}
    <AdhanToggle />
    {today && (today.verse || today.hadith) && <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {today.verse && <VerseCard verse={today.verse} />}
      {today.hadith && <HadithCard hadith={today.hadith} />}
    </section>}

    <section className="grid grid-cols-1 gap-4 xl:grid-cols-5 xl:items-start">
      <div className={`${card} xl:col-span-3`}>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div><h3 className="font-semibold capitalize text-slate-900">{t('Horaires de prière')} — {monthTitle(month)}</h3><p className="text-xs text-slate-500">{t('Calculés pour {0} (Ligue islamique mondiale, Asr malikite)', [timetable?.location.city || 'Dakar'])}</p></div>
          <div className="flex gap-2">
            <input type="month" aria-label={t('Mois')} value={month} onChange={event => event.target.value && setMonth(event.target.value)} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm" />
            <button type="button" onClick={printTimetable} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-800 hover:bg-slate-50"><Printer className="h-4 w-4" />{t('Imprimer')}</button>
          </div>
        </div>
        <div className="max-h-[460px] overflow-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[620px] text-sm">
            <thead className="sticky top-0 bg-slate-50 text-xs text-slate-600"><tr><th className="px-3 py-2 text-left">{t('Jour')}</th><th className="px-3 py-2 text-left">{t('Hégire')}</th>{COLUMNS.map(([key, label]) => <th key={key} className="px-2 py-2 text-center">{columnLabel(label)}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {(timetable?.days || []).map((day: any) => {
                const isToday = day.date === todayKey, friday = new Date(`${day.date}T12:00:00Z`).getUTCDay() === 5;
                return <tr key={day.date} className={isToday ? 'bg-emerald-50 font-semibold' : friday ? 'bg-slate-50/70' : ''}>
                  <td className="whitespace-nowrap px-3 py-1.5 capitalize text-slate-800">{shortDate(day.date)}{friday && <span className="ml-1.5 rounded bg-amber-100 px-1 text-[10px] font-semibold normal-case text-amber-800">{t('Joumou‘a')}</span>}</td>
                  <td className="whitespace-nowrap px-3 py-1.5 text-xs text-slate-500">{day.hijri.day} {day.hijri.monthName}</td>
                  {COLUMNS.map(([key]) => <td key={key} className={`px-2 py-1.5 text-center ${key === 'sunrise' ? 'text-slate-400' : 'text-slate-800'}`}>{prayerTime(day.times[key])}</td>)}
                </tr>;
              })}
            </tbody>
          </table>
        </div>
      </div>

      {events && <div className={`${card} xl:col-span-2`}>
        <h3 className="font-semibold text-slate-900">{t('Fêtes islamiques')} {events.academicYear ? `· ${events.academicYear.name}` : ''}</h3>
        <p className="mb-3 text-xs text-slate-500">{t('Dates calculées (calendrier Umm al-Qura). Au Sénégal, la date peut varier d’un jour selon l’observation de la lune : ajustez-la avant de l’ajouter.')}{events.adjustment ? ` (${events.adjustment > 0 ? '+' : ''}${events.adjustment} ${t('j')})` : ''}</p>
        {!upcoming.length ? <p className="py-6 text-center text-sm text-slate-400">{t('Aucun événement sur l’année scolaire.')}</p> :
          <ul className="space-y-2">{upcoming.map((event: any) => {
            const id = event.key + event.date;
            return <li key={id} className={`rounded-xl border p-3 ${event.past ? 'border-slate-100 opacity-60' : 'border-emerald-100 bg-emerald-50/40'}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0"><p className="font-semibold text-slate-900">{event.name}</p><p className="text-xs text-slate-500"><span className="capitalize">{longDate(event.date)}</span> · {event.hijri.label}</p></div>
                <span className="shrink-0 text-right text-sm text-emerald-800" dir="rtl" lang="ar">{event.nameAr}</span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {event.holiday && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">{t('Habituellement chômé')}</span>}
                {event.savedHolidays.map((holiday: any) => <span key={holiday.id} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">{t('Jour férié le {0}', [new Date(`${holiday.date}T12:00:00Z`).toLocaleDateString(locale(), { timeZone: 'UTC' })])}
                  {canManage && <button type="button" disabled={busy === holiday.id} onClick={() => void removeHoliday(holiday)} aria-label={t('Retirer le jour férié {0}', [holiday.name])} className="text-emerald-700 hover:text-rose-700"><CalendarX2 className="h-3.5 w-3.5" /></button>}</span>)}
                {canManage && !event.past && <span className="ml-auto inline-flex items-center gap-1.5">
                  <input type="date" aria-label={t('Date retenue pour {0}', [event.name])} value={dates[id] || event.date} onChange={change => setDates(current => ({ ...current, [id]: change.target.value }))} className="rounded-lg border border-slate-200 px-2 py-1 text-xs" />
                  <button type="button" disabled={busy === event.key} onClick={() => void addHoliday(event)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"><CalendarPlus className="h-3.5 w-3.5" />{t('Jour férié')}</button>
                </span>}
              </div>
            </li>;
          })}</ul>}
        {canManage && <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 p-3 text-sm">
          <Settings2 className="h-4 w-4 text-emerald-700" />
          <label htmlFor="hijri-adjustment" className="font-medium text-slate-700">{t('Décalage du calendrier hégirien')}</label>
          <select id="hijri-adjustment" disabled={busy === 'adjustment'} value={events.adjustment ?? 0} onChange={change => void changeAdjustment(Number(change.target.value))} className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-sm">
            {[-2, -1, 0, 1, 2].map(value => <option key={value} value={value}>{value > 0 ? `+${value}` : value} {t('jour(s)')}{value === 0 ? ' (Umm al-Qura)' : ''}</option>)}
          </select>
          <p className="w-full text-xs text-slate-500">{t('À utiliser si la commission nationale annonce le début du mois un jour plus tôt ou plus tard que le calcul.')}</p>
        </div>}
      </div>}
    </section>
  </div>;
}
