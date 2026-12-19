import { DoorBadgeSettings } from '../components/DoorBadgeSettings';
import { StaffSchedules } from '../components/StaffSchedules';
import { t, locale, statusLabel, roleLabel } from "../i18n/index";
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveReload } from '../live/LiveContext';
import { useQrScanner } from '../utils/useQrScanner';
import { ScannerControls } from '../components/ScannerControls';
import { staffAttendanceApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const errorMessage = (error: any) => error.response?.data?.message || error.message || t("An error occurred.");

export const StaffAttendancePage = () => {
  const { user } = useAuth();
  const isManager = Boolean(user?.roles?.some((role) => ['ADMIN', 'DIRECTEUR'].includes(role)));
  const [date, setDate] = useState(today());
  const [roster, setRoster] = useState<any>(null);
  const [calendar, setCalendar] = useState<any>(null);
  const [punchAction, setPunchAction] = useState<'arrival'|'departure'>('arrival');
  const [code, setCode] = useState('');
  const [cameraActive, setCameraActive] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const videoRef = useRef<HTMLVideoElement>(null);
  const busyRef = useRef(false);
  const lastScanRef = useRef({ code: '', at: 0 });

  const load = useCallback(async () => {
    try { setRoster(await staffAttendanceApi.list(date)); setCalendar(await staffAttendanceApi.getCalendar()); }
    catch (err) { setError(errorMessage(err)); }
  }, [date]);
  useEffect(() => { void load(); }, [load]);
  // Arrivals scanned at the door appear without reloading the page.
  useLiveReload(() => load(), ['staff-attendance']);

  const scan = useCallback(async (raw: string) => {
    const value = raw.trim();
    if (!value) return;
    const now = Date.now();
    const previous = lastScanRef.current;
    // Every camera frame refreshes the sighting: a held QR code is one scan.
    lastScanRef.current = { code: value, at: now };
    if (busyRef.current || (previous.code === value && now - previous.at < 5000)) return;
    busyRef.current = true; setBusy(true); setError(''); setMessage('');
    try {
      const result = await staffAttendanceApi.scan(value, punchAction);
      const event = result.event === 'arrival' ? t("Arrival recorded") : result.event === 'departure' ? t("Departure recorded") : result.event === 'already-arrived' ? t("Arrivée déjà enregistrée") : t("Attendance already complete");
      setMessage(`${result.teacher.firstName} ${result.teacher.lastName} · ${event}${result.attendance.minutesLate ? t(" · {0} min late", [result.attendance.minutesLate]) : ''}${result.offSchedule ? ` · ${t('hors emploi du temps')}` : ''}${result.attendance.minutesEarly ? ` · ${t('départ anticipé de {0} min (fin des cours à {1})', [result.attendance.minutesEarly, result.expectedEnd])}` : ''}`);
      setCode('');
      await load();
    } catch (err) { setError(errorMessage(err)); }
    finally { busyRef.current = false; setBusy(false); }
  }, [load, punchAction]);

  const scanner = useQrScanner(videoRef, cameraActive, text => { void scan(text); }, () => { setCameraActive(false); setError(t("Camera unavailable. You can enter the code manually.")); });

  const finalize = async () => {
    if (!window.confirm(t('Marquer absentes le {0} les personnes attendues ce jour-là et qui n’ont pas pointé ? Les personnes en repos selon leur emploi du temps ne sont pas comptées.', [date]))) return;
    try { const result = await staffAttendanceApi.finalize(date); setMessage(t("{0} absence records created.", [result.absencesRecorded])); await load(); }
    catch (err) { setError(errorMessage(err)); }
  };

  const excuse = async (person: any) => {
    const reason = window.prompt(t('Dispenser {0} le {1} — motif (ex. : pas de cours ce jour, absence autorisée) :', [`${person.firstName} ${person.lastName}`, date]), t('Pas de cours ce jour'));
    if (!reason?.trim()) return;
    try { await staffAttendanceApi.excuse(person.id, date, reason.trim()); setMessage(t('{0} dispensé(e) le {1}.', [`${person.firstName} ${person.lastName}`, date])); await load(); }
    catch (err) { setError(errorMessage(err)); }
  };

  const status = (person: any) => {
    const record = person.attendance;
    if (record?.status) return <><span className={record.status === 'ABSENT' ? 'text-rose-700' : record.status === 'LATE' ? 'text-amber-700' : record.status === 'EXCUSED' ? 'text-sky-700' : 'text-emerald-700'}>{statusLabel(record.status)}</span>{record.reason && <span className="block text-xs text-slate-500">{t(record.reason)}</span>}{record.minutesEarly > 0 && <span className="block text-xs font-semibold text-orange-700">{t('Départ anticipé · {0} min', [record.minutesEarly])}</span>}</>;
    if (person.expected && !person.expected.works) return <span className="text-slate-400">{t('Repos')}</span>;
    return <span className="text-slate-500">{t("Not checked in")}</span>;
  };

  const saveCalendar = async () => {
    try {
      await staffAttendanceApi.updateCalendar({ ...calendar.settings, restDays: String(calendar.settings.restDays).split(',').filter(Boolean).map(Number) });
      setMessage(t("Calendar saved.")); await load();
    } catch (err) { setError(errorMessage(err)); }
  };

  const addHoliday = async () => {
    try { await staffAttendanceApi.addHoliday(holidayDate, holidayName); setHolidayDate(''); setHolidayName(''); setMessage(t("Holiday saved.")); await load(); }
    catch (err) { setError(errorMessage(err)); }
  };

  return <div className="mx-auto max-w-6xl space-y-5">
    <div><h2 className="text-2xl font-bold">{t('Pointage du personnel')}</h2><p className="text-sm text-slate-600">{t('Scannez la carte personnelle de chaque membre du personnel à l’arrivée et au départ. Chacun est attendu selon son emploi du temps.')}</p></div>
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    {isManager && <DoorBadgeSettings />}
    <label className="block rounded-xl border bg-white p-3">{t('Action du contrôleur')}<select value={punchAction} onChange={e=>setPunchAction(e.target.value as 'arrival'|'departure')} className="ml-3 rounded-lg border p-2"><option value="arrival">{t('Arrivée')}</option><option value="departure">{t('Départ')}</option></select></label>
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
        <div className="mb-3 flex justify-between gap-3"><h3 className="font-bold">{t("Scanner")}</h3><button onClick={() => setCameraActive(!cameraActive)} className="text-sm text-emerald-700">{cameraActive ? t("Stop") : t("Start")} {t("the camera")}</button></div>
        <div className="overflow-hidden rounded-xl bg-slate-950"><video ref={videoRef} muted playsInline className={`h-[min(42dvh,360px)] min-h-52 w-full object-contain ${cameraActive ? 'block' : 'hidden'}`} />{!cameraActive && <div className="grid min-h-52 place-items-center text-slate-400">{t("Camera off")}</div>}</div>
        {cameraActive && <div className="mt-3"><ScannerControls scanner={scanner} /></div>}
        <form onSubmit={(event) => { event.preventDefault(); void scan(code); }} className="mt-3 flex flex-wrap gap-2"><input value={code} onChange={(event) => setCode(event.target.value)} placeholder={t("Teacher code")} className="min-w-0 flex-1 rounded-lg border p-3" /><button disabled={busy} className="rounded-lg bg-emerald-700 px-4 py-3 font-semibold text-white">{t("Save")}</button></form>
      </section>
      <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-bold">{t("Today’s attendance")}</h3><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="rounded-lg border p-2" /></div>
        {roster?.holiday && <p className="mt-3 rounded-lg bg-amber-50 p-2 text-sm">{t("Holiday:")}{roster.holiday.name}</p>}
        {roster && !roster.holiday && <p className="mt-3 rounded-lg bg-slate-50 p-2 text-sm">{roster.expectedCount ? t('{0} personne(s) attendue(s) ce jour selon les emplois du temps.', [roster.expectedCount]) : t('Jour de repos pour tout le personnel.')}</p>}
        <div className="mt-3 max-h-96 overflow-auto"><table className="min-w-full text-left text-sm"><thead><tr className="border-b"><th className="p-2">{t('Personne')}</th><th className="p-2">{t("Arrival")}</th><th className="p-2">{t("Departure")}</th><th className="p-2">{t("Status")}</th>{isManager && <th className="p-2"></th>}</tr></thead><tbody>{roster?.teachers?.map((teacher: any) => <tr key={teacher.id} className={`border-b ${teacher.expected && !teacher.expected.works && !teacher.attendance ? 'bg-slate-50/70' : ''}`}><td className="p-2">{teacher.firstName} {teacher.lastName}<span className="block text-xs text-slate-500">{(teacher.roles || []).map(roleLabel).join(' · ')}{teacher.expected?.works ? ` · ${teacher.expected.end ? t('attendu de {0} à {1}', [teacher.expected.start, teacher.expected.end]) : t('attendu à {0}', [teacher.expected.start])}` : ''}</span></td><td className="p-2">{teacher.attendance?.checkInAt ? new Date(teacher.attendance.checkInAt).toLocaleTimeString(locale()) : '—'}</td><td className="p-2">{teacher.attendance?.checkOutAt ? new Date(teacher.attendance.checkOutAt).toLocaleTimeString(locale()) : '—'}</td><td className="p-2">{status(teacher)}</td>{isManager && <td className="p-2">{!teacher.attendance?.checkInAt && teacher.attendance?.status !== 'EXCUSED' && !roster?.holiday && <button onClick={() => void excuse(teacher)} className="text-xs font-semibold text-sky-700">{t('Dispenser')}</button>}</td>}</tr>)}</tbody></table></div>
        {isManager && roster?.expectedCount > 0 && !roster?.holiday && <button onClick={finalize} className="mt-4 rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-700">{t("Finalize absences")}</button>}
      </section>
    </div>
    {isManager && <StaffSchedules onSaved={() => void load()} />}
    {isManager && calendar && <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5"><h3 className="font-bold">{t("Work calendar")}</h3><div className="mt-3 grid gap-3 sm:grid-cols-3"><label className="text-sm">{t('Jours de repos de l’école, par défaut pour ceux sans emploi du temps (0 = dimanche, 6 = samedi)')}<input value={calendar.settings.restDays} onChange={(event) => setCalendar({ ...calendar, settings: { ...calendar.settings, restDays: event.target.value } })} className="mt-1 w-full rounded-lg border p-2" /></label><label className="text-sm">{t("Start of day")}<input type="time" value={calendar.settings.startTime} onChange={(event) => setCalendar({ ...calendar, settings: { ...calendar.settings, startTime: event.target.value } })} className="mt-1 w-full rounded-lg border p-2" /></label><label className="text-sm">{t("Time zone")}<input value={calendar.settings.timeZone} onChange={(event) => setCalendar({ ...calendar, settings: { ...calendar.settings, timeZone: event.target.value } })} className="mt-1 w-full rounded-lg border p-2" /></label></div><button onClick={saveCalendar} className="mt-3 rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white">{t("Save calendar")}</button>
      <h4 className="mt-6 font-semibold">{t("Holidays and closures")}</h4><div className="mt-2 flex flex-wrap gap-2"><input type="date" value={holidayDate} onChange={(e) => setHolidayDate(e.target.value)} className="rounded-lg border p-2" /><input value={holidayName} onChange={(e) => setHolidayName(e.target.value)} placeholder={t("Holiday name")} className="min-w-0 flex-1 rounded-lg border p-2" /><button onClick={addHoliday} className="rounded-lg bg-emerald-700 px-4 py-2 text-white">{t("Add")}</button></div><ul className="mt-3 space-y-1 text-sm">{calendar.holidays.map((holiday: any) => <li key={holiday.id} className="flex justify-between gap-3 border-b py-2"><span>{holiday.date.slice(0, 10)} · {holiday.name}</span><button onClick={() => { void staffAttendanceApi.removeHoliday(holiday.id).then(load).catch((err) => setError(errorMessage(err))); }} className="text-rose-700">{t("Delete")}</button></li>)}</ul>
    </section>}
  </div>;
};
