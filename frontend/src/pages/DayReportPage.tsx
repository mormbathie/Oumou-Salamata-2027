import { useCallback, useEffect, useState } from 'react';
import api from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { t } from '../i18n';
import { escapeHtml, printSchoolDocument } from '../utils/schoolDocuments';

const errorMessage = (error: any) => error.response?.data?.message || error.message || t('An error occurred.');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const tone: Record<string, string> = { ABSENCE: 'bg-rose-100 text-rose-800', AUTHORIZED: 'bg-sky-100 text-sky-800', STRIKE: 'bg-amber-100 text-amber-900' };

/**
 * End-of-day report: for a date, the courses of each class from the timetables. The supervisor marks a course
 * that did not take place (absence, authorised absence, strike) and records incidents in a class. The
 * direction sees each month's courses not held per teacher.
 */
export function DayReportPage() {
  const { user } = useAuth();
  const manager = Boolean(user?.roles?.some((r: string) => ['ADMIN', 'DIRECTEUR'].includes(r)));
  const [tab, setTab] = useState<'day' | 'month'>('day');
  const [date, setDate] = useState(today());
  const [classKey, setClassKey] = useState('');
  const [options, setOptions] = useState<any>(null);
  const [report, setReport] = useState<any>(null);
  const [month, setMonth] = useState(today().slice(0, 7));
  const [summary, setSummary] = useState<any>(null);
  const [marking, setMarking] = useState<{ slotId: string; type: string; fromTime: string; note: string } | null>(null);
  const [incident, setIncident] = useState({ classKey: '', time: '', description: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => { api.get('/timetable/options').then(r => setOptions(r.data)).catch(e => setError(errorMessage(e))); }, []);
  const load = useCallback(async () => {
    setError('');
    try {
      if (tab === 'day') {
        const [kind, id] = classKey ? classKey.split(':') : [];
        setReport((await api.get('/timetable/day-report', { params: { date, ...(kind ? { kind, id } : {}) } })).data);
      } else setSummary((await api.get('/timetable/summary', { params: { month } })).data);
    } catch (e) { setError(errorMessage(e)); }
  }, [tab, date, classKey, month]);
  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true); setError(''); setMessage('');
    try { await action(); setMessage(t(done)); await load(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };
  const saveMark = () => marking && run(async () => { await api.post('/timetable/lesson-reports', { ...marking, date, fromTime: marking.fromTime || null }); setMarking(null); }, 'Cours signalé.');
  const unmark = (id: string) => window.confirm(t('Annuler ce signalement ?')) && run(() => api.delete(`/timetable/lesson-reports/${id}`), 'Signalement annulé.');
  const saveIncident = () => run(async () => {
    const [classKind, classId] = (incident.classKey || classKey).split(':');
    await api.post('/timetable/incidents', { classKind, classId, date, time: incident.time || null, description: incident.description });
    setIncident({ classKey: '', time: '', description: '' });
  }, 'Incident enregistré.');
  const removeIncident = (id: string) => window.confirm(t('Supprimer cet incident ?')) && run(() => api.delete(`/timetable/incidents/${id}`), 'Incident supprimé.');

  const printDay = () => {
    if (!report) return;
    const missed = report.lessons.filter((l: any) => l.report);
    const rows = missed.map((l: any) => `<tr><td>${escapeHtml(l.className)}</td><td>${escapeHtml(l.start)} – ${escapeHtml(l.end)}</td><td>${escapeHtml(l.subject)}</td><td>${escapeHtml(l.teacherName || '')}</td><td>${escapeHtml(t(report.types[l.report.type]))}${l.report.fromTime ? ` (${escapeHtml(t('dès'))} ${escapeHtml(l.report.fromTime)})` : ''}</td><td>${escapeHtml(l.report.note || '')}</td></tr>`).join('');
    const incidents = report.incidents.map((i: any) => `<tr><td>${escapeHtml(i.className)}</td><td>${escapeHtml(i.time || '')}</td><td>${escapeHtml(i.description)}</td><td>${escapeHtml(i.recordedByName || '')}</td></tr>`).join('');
    printSchoolDocument(t('Rapport de fin de journée du {0}', [new Date(`${date}T12:00:00Z`).toLocaleDateString('fr-FR')]),
      `<p>${escapeHtml(t('{0} cours prévus · {1} non assurés', [report.lessons.length, missed.length]))}</p><h3>${escapeHtml(t('Cours non assurés'))}</h3>${rows ? `<table><thead><tr><th>${t('Classe')}</th><th>${t('Heures')}</th><th>${t('Matière')}</th><th>${t('Enseignant')}</th><th>${t('Type')}</th><th>${t('Observation')}</th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="muted">${t('Aucun')}</p>`}<h3>${escapeHtml(t('Incidents'))}</h3>${incidents ? `<table><thead><tr><th>${t('Classe')}</th><th>${t('Heure')}</th><th>${t('Description')}</th><th>${t('Enregistré par')}</th></tr></thead><tbody>${incidents}</tbody></table>` : `<p class="muted">${t('Aucun')}</p>`}<div class="signatures"><span>${t('Le surveillant')}</span><span>${t('Le directeur')}</span></div>`);
  };

  const groups: [string, any[]][] = report ? Object.entries(report.lessons.reduce((acc: Record<string, any[]>, l: any) => ((acc[l.className] ||= []).push(l), acc), {})) : [];
  const input = 'mt-1 w-full rounded-lg border p-2';

  return <div className="mx-auto max-w-6xl space-y-4">
    <div><h2 className="text-2xl font-bold">{t('Rapport de fin de journée')}</h2>
      <p className="text-sm text-slate-600">{t('Les cours du jour viennent des emplois du temps. Signalez un cours non assuré (absence, absence autorisée, faits de grève) et déclarez les incidents survenus en classe. Ces signalements sont distincts des demandes d’absence accordées.')}</p></div>
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {message && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    {manager && <div className="flex gap-2">{(['day', 'month'] as const).map(v => <button key={v} onClick={() => setTab(v)} className={`rounded-lg border px-3 py-2 text-sm font-semibold ${tab === v ? 'border-emerald-600 bg-emerald-50 text-emerald-900' : ''}`}>{t(v === 'day' ? 'Journée' : 'Bilan du mois')}</button>)}</div>}

    {tab === 'day' && <>
      <section className="flex flex-wrap items-end gap-3 rounded-2xl bg-white p-4 shadow-sm">
        <label className="text-sm">{t('Date')}<input type="date" max={today()} value={date} onChange={e => setDate(e.target.value)} className="mt-1 block rounded-lg border p-2" /></label>
        <label className="text-sm">{t('Classe')}<select value={classKey} onChange={e => setClassKey(e.target.value)} className="mt-1 block rounded-lg border p-2"><option value="">{t('Toutes les classes')}</option>{options?.classes.map((c: any) => <option key={`${c.kind}:${c.id}`} value={`${c.kind}:${c.id}`}>{c.name}</option>)}</select></label>
        <button disabled={!report} onClick={printDay} className="rounded-lg border px-3 py-2 text-sm">{t('Imprimer / PDF')}</button>
      </section>
      {report?.holiday && <p className="rounded-lg bg-amber-50 p-3 text-sm">{t('Jour férié')} : {report.holiday.name}</p>}
      <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
        <h3 className="font-bold">{t('Cours du jour')}</h3>
        {report && !report.lessons.length && <p className="mt-2 text-sm text-slate-500">{t('Aucun cours prévu ce jour dans les emplois du temps.')}</p>}
        <div className="mt-3 space-y-4">{groups.map(([className, lessons]) => <div key={className}>
          <p className="mb-1 text-sm font-bold text-slate-700">{className}</p>
          <div className="divide-y rounded-xl border">{lessons.map((l: any) => <div key={l.id} className="p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span><b>{l.start} – {l.end}</b> · {l.subject}{l.groupName ? ` · ${l.groupName}` : ''} · <span className="text-slate-600">{l.teacherName || t('Sans enseignant')}</span></span>
              {l.report
                ? <span className="flex items-center gap-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${tone[l.report.type]}`}>{t(report.types[l.report.type])}{l.report.fromTime ? ` · ${t('dès')} ${l.report.fromTime}` : ''}</span><button disabled={busy} onClick={() => void unmark(l.report.id)} className="text-xs text-slate-500 underline">{t('Annuler')}</button></span>
                : <button disabled={busy} onClick={() => setMarking({ slotId: l.id, type: 'ABSENCE', fromTime: '', note: '' })} className="rounded-lg border border-rose-300 px-3 py-1 text-xs font-semibold text-rose-700">{t('Non assuré')}</button>}
            </div>
            {l.report?.note && <p className="mt-1 text-xs text-slate-500">{l.report.note} · {l.report.recordedByName}</p>}
            {marking && marking.slotId === l.id && <div className="mt-3 grid gap-2 rounded-lg bg-rose-50 p-3 sm:grid-cols-4">
              <label className="text-xs">{t('Type')}<select value={marking.type} onChange={e => { const v = e.target.value; setMarking(m => m && { ...m, type: v }); }} className={input}>{Object.entries(report.types).map(([k, v]) => <option key={k} value={k}>{t(v as string)}</option>)}</select></label>
              <label className="text-xs">{t('Absent à partir de (facultatif)')}<input type="time" min={l.start} max={l.end} value={marking.fromTime} onChange={e => { const v = e.target.value; setMarking(m => m && { ...m, fromTime: v }); }} className={input} /></label>
              <label className="text-xs sm:col-span-2">{t('Observation (facultatif)')}<input value={marking.note} onChange={e => { const v = e.target.value; setMarking(m => m && { ...m, note: v }); }} className={input} /></label>
              <div className="flex gap-2 sm:col-span-4"><button disabled={busy} onClick={() => void saveMark()} className="rounded-lg bg-rose-700 px-3 py-2 text-xs font-semibold text-white">{t('Enregistrer')}</button><button onClick={() => setMarking(null)} className="rounded-lg border bg-white px-3 py-2 text-xs">{t('Annuler')}</button></div>
            </div>}
          </div>)}</div>
        </div>)}</div>
        {report?.orphans?.length > 0 && <div className="mt-4 text-sm"><p className="font-semibold">{t('Signalements dont le cours a été retiré de l’emploi du temps')}</p>{report.orphans.map((o: any) => <p key={o.id} className="text-slate-600">{o.className} · {o.start} – {o.end} · {o.subject} · {o.teacherName} · {t(report.types[o.type])} <button onClick={() => void unmark(o.id)} className="text-xs underline">{t('Annuler')}</button></p>)}</div>}
      </section>
      <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
        <h3 className="font-bold">{t('Incidents')}</h3>
        <ul className="mt-2 space-y-2 text-sm">{report?.incidents.map((i: any) => <li key={i.id} className="flex justify-between gap-3 border-b pb-2"><span><b>{i.className}</b>{i.time ? ` · ${i.time}` : ''} — {i.description} <span className="text-xs text-slate-500">· {i.recordedByName}</span></span><button onClick={() => void removeIncident(i.id)} className="text-xs text-rose-700">{t('Supprimer')}</button></li>)}
          {report && !report.incidents.length && <li className="text-slate-500">{t('Aucun incident déclaré ce jour.')}</li>}</ul>
        <div className="mt-3 grid gap-2 sm:grid-cols-[14rem_8rem_1fr_auto] sm:items-end">
          <label className="text-sm">{t('Classe')}<select value={incident.classKey || classKey} onChange={e => setIncident({ ...incident, classKey: e.target.value })} className={input}><option value="">{t('Choisir')}</option>{options?.classes.map((c: any) => <option key={`${c.kind}:${c.id}`} value={`${c.kind}:${c.id}`}>{c.name}</option>)}</select></label>
          <label className="text-sm">{t('Heure')}<input type="time" value={incident.time} onChange={e => setIncident({ ...incident, time: e.target.value })} className={input} /></label>
          <label className="text-sm">{t('Ce qui s’est passé')}<input value={incident.description} onChange={e => setIncident({ ...incident, description: e.target.value })} placeholder={t('Ex. bagarre entre deux élèves, accident en récréation…')} className={input} /></label>
          <button disabled={busy || !(incident.classKey || classKey) || incident.description.trim().length < 3} onClick={() => void saveIncident()} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{t('Déclarer')}</button>
        </div>
      </section>
    </>}

    {tab === 'month' && <section className="rounded-2xl bg-white p-4 shadow-sm sm:p-5">
      <label className="text-sm">{t('Mois')}<input type="month" value={month} onChange={e => setMonth(e.target.value)} className="mt-1 block rounded-lg border p-2" /></label>
      {summary && <>
        <table className="mt-4 min-w-full text-left text-sm"><thead><tr className="border-b text-slate-500"><th className="p-2">{t('Enseignant')}</th>{Object.entries(summary.types).map(([k, v]) => <th key={k} className="p-2">{t(v as string)}</th>)}<th className="p-2">{t('Heures perdues')}</th></tr></thead>
          <tbody>{summary.teachers.map((r: any) => <tr key={r.teacherName} className="border-b"><td className="p-2 font-medium">{r.teacherName}</td><td className="p-2">{r.ABSENCE || '—'}</td><td className="p-2">{r.AUTHORIZED || '—'}</td><td className="p-2">{r.STRIKE || '—'}</td><td className="p-2">{Math.floor(r.minutes / 60)} h{r.minutes % 60 ? String(r.minutes % 60).padStart(2, '0') : ''}</td></tr>)}</tbody></table>
        {!summary.teachers.length && <p className="mt-3 text-sm text-slate-500">{t('Aucun cours non assuré ce mois-ci.')}</p>}
        <h3 className="mt-6 font-bold">{t('Incidents du mois')} ({summary.incidents.length})</h3>
        <ul className="mt-2 space-y-1 text-sm">{summary.incidents.map((i: any) => <li key={i.id}>{new Date(i.date).toLocaleDateString('fr-FR')} · <b>{i.className}</b>{i.time ? ` · ${i.time}` : ''} — {i.description}</li>)}</ul>
      </>}
    </section>}
  </div>;
}
