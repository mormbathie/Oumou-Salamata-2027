import { useEffect, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { AlertTriangle, Baby, BookHeart, DoorOpen, HeartPulse, Phone, Plus, Save, Search, ShieldCheck, UserRound, X } from 'lucide-react';
import { preschoolApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { useFeatures } from '../auth/FeaturesContext';
import { useLiveReload } from '../live/LiveContext';
import { t, locale } from '../i18n/index';

type Tab = 'pupils' | 'pickups' | 'diary' | 'health';
const input = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50';
const primary = `${button} bg-emerald-700 text-white hover:bg-emerald-800`;
const ghost = `${button} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const time = (value: string) => new Date(value).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
const dayLabel = (value: string) => new Date(value.length === 10 ? `${value}T00:00:00Z` : value).toLocaleDateString(locale(), { timeZone: 'UTC' });
const errorText = (e: any, fallback: string) => { const message = e?.response?.data?.message; return (Array.isArray(message) ? message.join(' ') : message) || fallback; };
export const MEALS: Record<string, string> = { ALL: 'A tout mangé', MOST: 'A bien mangé', LITTLE: 'A peu mangé', NOTHING: 'N’a pas mangé' };
export const NAPS: Record<string, string> = { YES: 'A dormi', SHORT: 'Courte sieste', NO: 'Pas de sieste' };
export const MOODS: Record<string, string> = { HAPPY: 'Joyeux', CALM: 'Calme', TIRED: 'Fatigué', UPSET: 'Contrarié' };

function Card({ title, actions, children }: { title?: string; actions?: ReactNode; children: ReactNode }) {
  return <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    {(title || actions) && <div className="mb-3 flex flex-wrap items-center justify-between gap-2">{title && <h3 className="font-bold text-slate-900">{title}</h3>}{actions}</div>}
    {children}
  </section>;
}

/** Maternelle (TPS, PS, MS, GS): pupils by section, pick-ups at the gate, daily notebook and health. */
export function PreschoolPage() {
  const { hasRole } = useAuth();
  const { isEnabled } = useFeatures();
  const gateOnly = hasRole(['CONTROLEUR_PRESENCE']) && !hasRole(['ADMIN', 'DIRECTEUR', 'ENSEIGNANT']);
  const office = hasRole(['ADMIN', 'DIRECTEUR']);
  const tabs = ([
    { id: 'pupils', label: t('Élèves par section'), icon: Baby, show: !gateOnly },
    { id: 'pickups', label: t('Sorties et personnes autorisées'), icon: DoorOpen, show: isEnabled('preschool.pickups') },
    { id: 'diary', label: t('Cahier de liaison'), icon: BookHeart, show: !gateOnly && isEnabled('preschool.diary') },
    { id: 'health', label: t('Santé et allergies'), icon: HeartPulse, show: !gateOnly && isEnabled('preschool.health') },
  ] as const).filter(tab => tab.show);
  const [tab, setTab] = useState<Tab>(tabs[0]?.id || 'pickups');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const reload = () => gateOnly ? Promise.resolve() : preschoolApi.pupils().then(setData).catch(e => setError(errorText(e, t('Chargement impossible.'))));
  useEffect(() => { void reload(); }, []);
  const classrooms = useMemo(() => (data?.sections || []).flatMap((section: any) => section.classrooms.map((c: any) => ({ ...c, section: t(section.label) }))), [data]);

  return <div className="mx-auto max-w-6xl space-y-5">
    <div>
      <h2 className="flex items-center gap-2 text-2xl font-bold text-slate-900"><Baby className="h-7 w-7 text-emerald-700"/>{t('Préscolaire')}</h2>
      <p className="mt-1 text-sm text-slate-500">{t('Maternelle : toute petite, petite, moyenne et grande section.')}</p>
    </div>
    {data && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{data.sections.map((section: any) => <div key={section.key} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="text-sm font-semibold text-slate-600">{t(section.label)}</p><p className="text-2xl font-bold text-slate-900">{section.count}</p>
      <p className="text-xs text-slate-500">{t('{0} garçon(s) · {1} fille(s)', [section.boys, section.girls])}{section.allergies ? ` · ${t('{0} allergie(s)', [section.allergies])}` : ''}</p>
    </div>)}</div>}
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    <nav className="flex gap-1 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1 shadow-sm">{tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => setTab(id)}
      className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${tab === id ? 'bg-emerald-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}><Icon className="h-4 w-4"/>{label}</button>)}</nav>
    {tab === 'pupils' && data && <PupilsTab data={data} office={office} onChanged={reload}/>}
    {tab === 'pickups' && <PickupsTab classrooms={classrooms}/>}
    {tab === 'diary' && <DiaryTab classrooms={classrooms}/>}
    {tab === 'health' && data && <HealthTab pupils={data.pupils} onChanged={reload}/>}
  </div>;
}

function PupilsTab({ data, office, onChanged }: { data: any; office: boolean; onChanged: () => void }) {
  const { isEnabled } = useFeatures();
  const [section, setSection] = useState('');
  const [classroomId, setClassroomId] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<any>(null);
  const pupils = data.pupils.filter((p: any) => (!section || p.section === section) && (!classroomId || p.classroom?.id === classroomId)
    && (!search.trim() || `${p.firstName} ${p.lastName} ${p.matricule} ${p.parent?.name || ''}`.toLowerCase().includes(search.trim().toLowerCase())));
  const classes = data.sections.filter((s: any) => !section || s.key === section).flatMap((s: any) => s.classrooms);
  const badge = 'rounded-md px-1.5 py-0.5 text-[11px] font-semibold';
  return <Card>
    <div className="mb-3 grid gap-2 sm:grid-cols-3">
      <select aria-label={t('Section')} value={section} onChange={e => { setSection(e.target.value); setClassroomId(''); }} className={input}><option value="">{t('Toutes les sections')}</option>{data.sections.map((s: any) => <option key={s.key} value={s.key}>{t(s.label)} ({s.count})</option>)}</select>
      <select aria-label={t('Classe')} value={classroomId} onChange={e => setClassroomId(e.target.value)} className={input}><option value="">{t('Toutes les classes')}</option>{classes.map((c: any) => <option key={c.id} value={c.id}>{c.name} ({c.count})</option>)}</select>
      <label className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400"/><input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('Enfant, parent, matricule…')} className={`${input} pl-8`}/></label>
    </div>
    {!pupils.length ? <p className="p-6 text-center text-sm text-slate-500">{t('Aucun enfant.')}</p> : <ul className="divide-y divide-slate-100">{pupils.map((p: any) => <li key={p.id}>
      <button type="button" onClick={() => setOpen(p)} className="flex w-full flex-wrap items-center gap-3 py-3 text-left hover:bg-slate-50">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-bold ${p.gender === 'FEMALE' ? 'bg-rose-50 text-rose-700' : 'bg-sky-50 text-sky-700'}`}>{p.firstName[0]}{p.lastName[0]}</span>
        <span className="min-w-0 flex-1"><b className="block text-slate-900">{p.lastName} {p.firstName}</b>
          <span className="block text-xs text-slate-500">{p.classroom?.name} · {p.age}{p.parent ? ` · ${p.parent.name} (${p.parent.phone})` : ''}</span>
          <span className="mt-1 flex flex-wrap gap-1">
            {p.health.allergies && <span className={`${badge} bg-rose-100 text-rose-800`}>⚠ {t('Allergie : {0}', [p.health.allergies])}</span>}
            {p.fullDay && <span className={`${badge} bg-slate-100 text-slate-700`}>{t('Journée continue')}</span>}
            {isEnabled('preschool.pickups') && <span className={`${badge} ${p.pickupPersons ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>{p.pickupPersons ? t('{0} personne(s) autorisée(s)', [p.pickupPersons]) : t('Aucune personne autorisée')}</span>}
          </span></span>
      </button>
    </li>)}</ul>}
    {open && <PupilDrawer pupil={open} office={office} onClose={() => { setOpen(null); onChanged(); }}/>}
  </Card>;
}

function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40" role="dialog" aria-modal="true" onClick={onClose}>
    <div className="h-full w-full max-w-lg overflow-y-auto bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white px-5 py-4"><h3 className="font-bold text-slate-900">{title}</h3><button type="button" onClick={onClose} aria-label={t('Fermer')} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5"/></button></div>
      <div className="space-y-5 p-5">{children}</div>
    </div>
  </div>;
}

function PupilDrawer({ pupil, office, onClose }: { pupil: any; office: boolean; onClose: () => void }) {
  const { isEnabled } = useFeatures();
  return <Drawer title={`${pupil.firstName} ${pupil.lastName}`} onClose={onClose}>
    <div className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
      <p>{t(pupil.sectionLabel)} · {pupil.classroom?.name}{pupil.classroom?.teacher ? ` · ${pupil.classroom.teacher}` : ''}</p>
      <p>{t('Né(e) le {0} ({1}) · {2}', [dayLabel(String(pupil.dateOfBirth).slice(0, 10)), pupil.age, pupil.matricule])}</p>
      {pupil.parent && <p className="mt-1 flex items-center gap-1"><Phone className="h-3.5 w-3.5"/>{pupil.parent.name} — <a href={`tel:${pupil.parent.phone}`} className="font-semibold text-emerald-800 underline">{pupil.parent.phone}</a></p>}
    </div>
    {isEnabled('preschool.health') && <HealthProfile pupil={pupil} editable={office}/>}
    {isEnabled('preschool.pickups') && <PersonsEditor studentId={pupil.id} editable={office}/>}
  </Drawer>;
}

function HealthProfile({ pupil, editable }: { pupil: any; editable: boolean }) {
  const [form, setForm] = useState({ allergies: pupil.health.allergies || '', medicalTreatment: pupil.health.medicalTreatment || '', healthNotes: pupil.health.healthNotes || '', bloodGroup: pupil.health.bloodGroup || '', emergencyContactName: pupil.health.emergencyContactName || '', emergencyContactPhone: pupil.health.emergencyContactPhone || '' });
  const [message, setMessage] = useState('');
  const save = async () => {
    try { await preschoolApi.updateHealth(pupil.id, form); pupil.health = { ...pupil.health, ...form }; setMessage(t('Fiche santé enregistrée.')); }
    catch (e: any) { setMessage(errorText(e, t('Enregistrement impossible.'))); }
  };
  const field = (key: keyof typeof form, label: string, placeholder = '') => <label className="block text-sm font-medium text-slate-700">{label}<input value={form[key]} disabled={!editable} onChange={e => setForm({ ...form, [key]: e.target.value })} placeholder={placeholder} className={`${input} mt-1 disabled:bg-slate-50`}/></label>;
  return <div className="space-y-2">
    <h4 className="flex items-center gap-1.5 font-bold text-slate-900"><HeartPulse className="h-4 w-4 text-rose-600"/>{t('Santé')}</h4>
    {field('allergies', t('Allergies'), t('Ex. arachide, lait…'))}
    {field('medicalTreatment', t('Traitement en cours'))}
    {field('healthNotes', t('Remarques'))}
    <div className="grid gap-2 sm:grid-cols-3">{field('bloodGroup', t('Groupe sanguin'))}<div className="sm:col-span-2">{field('emergencyContactName', t('Contact d’urgence'))}</div></div>
    {field('emergencyContactPhone', t('Téléphone d’urgence'))}
    {editable ? <div className="flex items-center gap-3"><button type="button" onClick={() => void save()} className={primary}><Save className="h-4 w-4"/>{t('Enregistrer')}</button>{message && <span className="text-xs text-slate-600">{message}</span>}</div>
      : <p className="text-xs text-slate-500">{t('Seule la direction modifie la fiche santé.')}</p>}
  </div>;
}

function PersonsEditor({ studentId, editable }: { studentId: string; editable: boolean }) {
  const [persons, setPersons] = useState<any[]>([]);
  const [form, setForm] = useState({ fullName: '', relation: '', phone: '', idNumber: '' });
  const [error, setError] = useState('');
  const load = () => preschoolApi.persons(studentId).then(setPersons).catch(e => setError(errorText(e, t('Chargement impossible.'))));
  useEffect(() => { void load(); }, [studentId]);
  const add = async (event: FormEvent) => {
    event.preventDefault(); setError('');
    try { await preschoolApi.createPerson({ studentId, ...form }); setForm({ fullName: '', relation: '', phone: '', idNumber: '' }); await load(); }
    catch (e: any) { setError(errorText(e, t('Ajout impossible.'))); }
  };
  const toggle = async (person: any) => { try { await preschoolApi.updatePerson(person.id, { active: !person.active }); await load(); } catch (e: any) { setError(errorText(e, t('Modification impossible.'))); } };
  return <div className="space-y-2">
    <h4 className="flex items-center gap-1.5 font-bold text-slate-900"><ShieldCheck className="h-4 w-4 text-emerald-700"/>{t('Personnes autorisées à récupérer l’enfant')}</h4>
    <p className="text-xs text-slate-500">{t('Le parent de la fiche est toujours autorisé. Ajoutez ici les autres personnes (tante, grand frère, chauffeur…).')}</p>
    <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">{persons.map(person => <li key={person.id} className={`flex items-center gap-2 px-3 py-2 text-sm ${person.active ? '' : 'text-slate-400 line-through'}`}>
      <UserRound className="h-4 w-4 shrink-0"/><span className="min-w-0 flex-1"><b>{person.fullName}</b> · {person.relation}{person.phone ? ` · ${person.phone}` : ''}{person.idNumber ? ` · ${t('pièce {0}', [person.idNumber])}` : ''}</span>
      {editable && <button type="button" onClick={() => void toggle(person)} className="text-xs font-semibold text-slate-600 underline">{person.active ? t('Retirer') : t('Rétablir')}</button>}
    </li>)}{!persons.length && <li className="px-3 py-2 text-sm text-slate-500">{t('Aucune autre personne.')}</li>}</ul>
    {editable && <form onSubmit={add} className="grid gap-2 rounded-xl bg-slate-50 p-3 sm:grid-cols-2">
      <input required value={form.fullName} onChange={e => setForm({ ...form, fullName: e.target.value })} placeholder={t('Prénom et nom *')} className={input}/>
      <input required value={form.relation} onChange={e => setForm({ ...form, relation: e.target.value })} placeholder={t('Lien (tante, chauffeur…) *')} className={input}/>
      <input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} placeholder={t('Téléphone')} className={input}/>
      <input value={form.idNumber} onChange={e => setForm({ ...form, idNumber: e.target.value })} placeholder={t('N° de pièce d’identité')} className={input}/>
      <button type="submit" className={`${primary} sm:col-span-2`}><Plus className="h-4 w-4"/>{t('Ajouter')}</button>
    </form>}
    {error && <p className="text-sm text-rose-700">{error}</p>}
  </div>;
}

function PickupsTab({ classrooms }: { classrooms: any[] }) {
  const [date, setDate] = useState(today());
  const [classroomId, setClassroomId] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [other, setOther] = useState<any>(null);
  const load = () => preschoolApi.board(date, classroomId || undefined).then(setRows).catch(e => setError(errorText(e, t('Chargement impossible.'))));
  useEffect(() => { void load(); }, [date, classroomId]);
  useLiveReload(() => load());
  const record = async (body: any) => { setError(''); try { await preschoolApi.logPickup(body); await load(); } catch (e: any) { setError(errorText(e, t('Enregistrement impossible.'))); } };
  const visible = rows.filter(row => !search.trim() || row.name.toLowerCase().includes(search.trim().toLowerCase()));
  const gone = rows.filter(row => row.logs.length).length;
  const isToday = date === today();
  const classOptions = classrooms.length ? classrooms : [...new Map(rows.filter(r => r.classroom).map(r => [r.classroom.id, r.classroom])).values()];
  const chip = 'rounded-lg border px-2.5 py-1.5 text-xs font-semibold';
  return <Card title={t('Sorties du {0} — {1}/{2} enfant(s) récupéré(s)', [dayLabel(date), gone, rows.length])}>
    <div className="mb-3 grid gap-2 sm:grid-cols-3">
      <input type="date" aria-label={t('Date')} max={today()} value={date} onChange={e => setDate(e.target.value)} className={input}/>
      <select aria-label={t('Classe')} value={classroomId} onChange={e => setClassroomId(e.target.value)} className={input}><option value="">{t('Toutes les classes')}</option>{classOptions.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <label className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400"/><input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('Chercher un enfant…')} className={`${input} pl-8`}/></label>
    </div>
    {error && <p role="alert" className="mb-2 rounded-lg bg-rose-50 p-2 text-sm text-rose-800">{error}</p>}
    <ul className="divide-y divide-slate-100">{visible.map(row => <li key={row.id} className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><b className="text-slate-900">{row.name}</b> <span className="text-xs text-slate-500">{row.classroom?.name}</span>
          {row.logs.map((log: any) => <p key={log.id} className={`text-xs ${log.authorized ? 'text-emerald-700' : 'font-semibold text-amber-800'}`}>{log.authorized ? '✓' : '⚠'} {t('Récupéré(e) à {0} par {1}', [time(log.pickedUpAt), log.personName])}{log.relation ? ` (${log.relation})` : ''}{log.note ? ` — ${log.note}` : ''}</p>)}</div>
        {isToday && <div className="flex flex-wrap gap-1.5">
          {row.parent && <button type="button" onClick={() => void record({ studentId: row.id, parent: true })} className={`${chip} border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}>{row.parent.name} ({row.parent.relation})</button>}
          {row.persons.map((person: any) => <button key={person.id} type="button" onClick={() => void record({ studentId: row.id, pickupPersonId: person.id })} className={`${chip} border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}>{person.fullName} ({person.relation})</button>)}
          <button type="button" onClick={() => setOther(row)} className={`${chip} border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100`}>{t('Autre personne…')}</button>
        </div>}
      </div>
    </li>)}{!visible.length && <li className="py-6 text-center text-sm text-slate-500">{t('Aucun enfant.')}</li>}</ul>
    {other && <OtherPersonDialog row={other} onClose={() => setOther(null)} onSave={async body => { await record({ studentId: other.id, ...body }); setOther(null); }}/>}
  </Card>;
}

function OtherPersonDialog({ row, onClose, onSave }: { row: any; onClose: () => void; onSave: (body: any) => Promise<void> }) {
  const [form, setForm] = useState({ personName: '', relation: '', note: '' });
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true">
    <form onSubmit={e => { e.preventDefault(); void onSave(form); }} className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 text-sm shadow-2xl">
      <h3 className="flex items-center gap-2 font-bold text-amber-900"><AlertTriangle className="h-5 w-5"/>{t('Personne non inscrite — {0}', [row.name])}</h3>
      <p className="text-xs text-slate-600">{t('Vérifiez avec le parent avant de laisser partir l’enfant. Cette sortie sera signalée à la direction.')}</p>
      <input required value={form.personName} onChange={e => setForm({ ...form, personName: e.target.value })} placeholder={t('Nom de la personne *')} className={input}/>
      <input value={form.relation} onChange={e => setForm({ ...form, relation: e.target.value })} placeholder={t('Lien avec l’enfant')} className={input}/>
      <input required value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder={t('Qui a donné l’accord ? (ex. appel de la maman à 16h) *')} className={input}/>
      <div className="flex justify-end gap-2"><button type="button" onClick={onClose} className={ghost}>{t('Annuler')}</button><button type="submit" className={`${button} bg-amber-600 text-white`}>{t('Enregistrer la sortie')}</button></div>
    </form>
  </div>;
}

function DiaryTab({ classrooms }: { classrooms: any[] }) {
  const [date, setDate] = useState(today());
  const [classroomId, setClassroomId] = useState(classrooms[0]?.id || '');
  const [rows, setRows] = useState<any[]>([]);
  const [pages, setPages] = useState<Record<string, any>>({});
  const [saved, setSaved] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!classroomId && classrooms[0]) setClassroomId(classrooms[0].id); }, [classrooms]);
  useEffect(() => {
    if (!classroomId) return;
    preschoolApi.diary(date, classroomId).then(result => {
      setRows(result);
      const initial = Object.fromEntries(result.map((row: any) => [row.id, { meal: row.entry?.meal || '', nap: row.entry?.nap || '', mood: row.entry?.mood || '', activities: row.entry?.activities || '', health: row.entry?.health || '', message: row.entry?.message || '' }]));
      setPages(initial); setSaved(JSON.stringify(initial)); setMessage('');
    }).catch(e => setMessage(errorText(e, t('Chargement impossible.'))));
  }, [date, classroomId]);
  const dirty = JSON.stringify(pages) !== saved;
  const set = (id: string, patch: any) => setPages(current => ({ ...current, [id]: { ...current[id], ...patch } }));
  const applyAll = (patch: any) => setPages(current => Object.fromEntries(Object.entries(current).map(([id, page]) => [id, { ...page, ...patch }])));
  const save = async () => {
    setBusy(true); setMessage('');
    try {
      const before = JSON.parse(saved);
      const changed = Object.entries(pages).filter(([id, page]) => JSON.stringify(page) !== JSON.stringify(before[id])).map(([studentId, page]) => ({ studentId, ...page }));
      if (changed.length) await preschoolApi.saveDiary(date, changed);
      setSaved(JSON.stringify(pages)); setMessage(t('Cahier enregistré ({0} enfant(s)). Les parents le voient dans leur espace.', [changed.length]));
    } catch (e: any) { setMessage(errorText(e, t('Enregistrement impossible.'))); }
    finally { setBusy(false); }
  };
  const select = (value: string, options: Record<string, string>, onChange: (value: string) => void, label: string) =>
    <select aria-label={label} value={value} onChange={e => onChange(e.target.value)} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"><option value="">{label}…</option>{Object.entries(options).map(([key, text]) => <option key={key} value={key}>{t(text)}</option>)}</select>;
  const small = 'rounded-lg border border-slate-200 px-2 py-1.5 text-xs';
  return <Card title={t('Cahier de liaison')} actions={<button type="button" disabled={!dirty || busy} onClick={() => void save()} className={primary}><Save className="h-4 w-4"/>{busy ? t('Enregistrement…') : t('Enregistrer la journée')}</button>}>
    <div className="mb-3 grid gap-2 sm:grid-cols-2">
      <select aria-label={t('Classe')} value={classroomId} onChange={e => setClassroomId(e.target.value)} className={input}>{classrooms.map((c: any) => <option key={c.id} value={c.id}>{c.name} — {c.section}</option>)}</select>
      <input type="date" aria-label={t('Date')} max={today()} value={date} onChange={e => setDate(e.target.value)} className={input}/>
    </div>
    {rows.length > 0 && <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 p-2 text-xs text-slate-600">{t('Pour toute la classe :')}
      {select('', MEALS, value => applyAll({ meal: value }), t('Repas'))}{select('', NAPS, value => applyAll({ nap: value }), t('Sieste'))}
      <input placeholder={t('Activité du jour pour tous (Entrée)')} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); applyAll({ activities: (e.target as HTMLInputElement).value }); } }} className={`min-w-48 flex-1 ${small}`}/>
    </div>}
    {message && <p className="mb-2 rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800">{message}</p>}
    <ul className="space-y-2">{rows.map(row => { const page = pages[row.id] || {}; return <li key={row.id} className="rounded-xl border border-slate-200 p-3">
      <p className="mb-2 font-semibold text-slate-900">{row.name}{row.allergies && <span className="ml-2 rounded-md bg-rose-100 px-1.5 py-0.5 text-[11px] font-semibold text-rose-800">⚠ {row.allergies}</span>}</p>
      <div className="flex flex-wrap gap-2">{select(page.meal, MEALS, value => set(row.id, { meal: value }), t('Repas'))}{select(page.nap, NAPS, value => set(row.id, { nap: value }), t('Sieste'))}{select(page.mood, MOODS, value => set(row.id, { mood: value }), t('Humeur'))}</div>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <input value={page.activities} onChange={e => set(row.id, { activities: e.target.value })} maxLength={500} placeholder={t('Activités')} className={small}/>
        <input value={page.health} onChange={e => set(row.id, { health: e.target.value })} maxLength={300} placeholder={t('Santé (ex. un peu de fièvre)')} className={small}/>
        <input value={page.message} onChange={e => set(row.id, { message: e.target.value })} maxLength={500} placeholder={t('Message aux parents')} className={small}/>
      </div>
    </li>; })}{!rows.length && <li className="py-6 text-center text-sm text-slate-500">{t('Aucun enfant dans cette classe.')}</li>}</ul>
  </Card>;
}

function HealthTab({ pupils, onChanged }: { pupils: any[]; onChanged: () => void }) {
  const [logs, setLogs] = useState<any[]>([]);
  const [form, setForm] = useState({ studentId: '', reason: '', care: '', medication: '', parentNotified: false });
  const [error, setError] = useState('');
  const load = () => preschoolApi.healthLogs().then(setLogs).catch(e => setError(errorText(e, t('Chargement impossible.'))));
  useEffect(() => { void load(); }, []);
  const submit = async (event: FormEvent) => {
    event.preventDefault(); setError('');
    try { await preschoolApi.createHealthLog(form); setForm({ studentId: '', reason: '', care: '', medication: '', parentNotified: false }); await load(); onChanged(); }
    catch (e: any) { setError(errorText(e, t('Enregistrement impossible.'))); }
  };
  const allergic = pupils.filter(p => p.health.allergies || p.health.medicalTreatment);
  return <div className="grid gap-5 lg:grid-cols-2">
    <Card title={t('Allergies et traitements ({0})', [allergic.length])}>
      {!allergic.length ? <p className="text-sm text-slate-500">{t('Aucune allergie ni traitement enregistré. La direction complète la fiche santé depuis l’onglet « Élèves par section ».')}</p>
        : <ul className="divide-y divide-slate-100">{allergic.map(p => <li key={p.id} className="py-2 text-sm"><b>{p.lastName} {p.firstName}</b> <span className="text-xs text-slate-500">{p.classroom?.name}</span>
          {p.health.allergies && <p className="text-rose-700">⚠ {t('Allergie : {0}', [p.health.allergies])}</p>}{p.health.medicalTreatment && <p className="text-slate-700">{t('Traitement : {0}', [p.health.medicalTreatment])}</p>}
          {p.health.emergencyContactPhone && <p className="text-xs text-slate-500">{t('Urgence : {0}', [`${p.health.emergencyContactName || ''} ${p.health.emergencyContactPhone}`.trim()])}</p>}</li>)}</ul>}
    </Card>
    <Card title={t('Passage à l’infirmerie')}>
      <form onSubmit={submit} className="space-y-2 text-sm">
        <select required aria-label={t('Enfant')} value={form.studentId} onChange={e => setForm({ ...form, studentId: e.target.value })} className={input}><option value="">{t('Choisir un enfant…')}</option>{pupils.map(p => <option key={p.id} value={p.id}>{p.lastName} {p.firstName} · {p.classroom?.name}</option>)}</select>
        <input required value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} placeholder={t('Motif (fièvre, chute…) *')} className={input}/>
        <input value={form.care} onChange={e => setForm({ ...form, care: e.target.value })} placeholder={t('Soins donnés')} className={input}/>
        <input value={form.medication} onChange={e => setForm({ ...form, medication: e.target.value })} placeholder={t('Médicament (avec accord du parent)')} className={input}/>
        <label className="flex items-center gap-2 text-slate-700"><input type="checkbox" checked={form.parentNotified} onChange={e => setForm({ ...form, parentNotified: e.target.checked })}/>{t('Parent prévenu')}</label>
        <button type="submit" className={primary}><Plus className="h-4 w-4"/>{t('Enregistrer')}</button>
        {error && <p className="text-rose-700">{error}</p>}
      </form>
      <ul className="mt-4 divide-y divide-slate-100">{logs.map(log => <li key={log.id} className="py-2 text-sm"><b>{log.student.firstName} {log.student.lastName}</b> · {new Date(log.occurredAt).toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
        <p className="text-slate-700">{log.reason}{log.care ? ` — ${log.care}` : ''}{log.medication ? ` — ${log.medication}` : ''}</p>
        <p className="text-xs text-slate-500">{log.parentNotified ? t('Parent prévenu') : t('Parent non prévenu')} · {log.actorName}</p></li>)}</ul>
    </Card>
  </div>;
}

/** Parent portal: the notebook of the last days and the people allowed to collect the child. */
export function ParentNotebook({ studentId }: { studentId: string }) {
  const { isEnabled } = useFeatures();
  const [child, setChild] = useState<any>(null);
  const on = isEnabled('preschool') && isEnabled('preschool.diary');
  useEffect(() => { setChild(null); if (on) preschoolApi.forParent().then((rows: any[]) => setChild(rows.find(row => row.id === studentId) || null)).catch(() => undefined); }, [studentId, on]);
  if (!child) return null;
  return <section className="rounded-xl border bg-white p-5">
    <h2 className="flex items-center gap-2 text-xl font-semibold"><BookHeart className="h-5 w-5 text-emerald-700"/>{t('Cahier de liaison')}</h2>
    {!child.diary.length && <p className="mt-2 text-sm text-slate-500">{t('Aucune page pour le moment.')}</p>}
    <ul className="mt-2 divide-y divide-slate-100">{child.diary.map((page: any) => <li key={page.date} className="py-2 text-sm">
      <b>{dayLabel(String(page.date).slice(0, 10))}</b>
      <p className="text-slate-700">{[page.meal && t(MEALS[page.meal]), page.nap && t(NAPS[page.nap]), page.mood && t(MOODS[page.mood])].filter(Boolean).join(' · ')}</p>
      {page.activities && <p className="text-slate-700">{t('Activités')} : {page.activities}</p>}
      {page.health && <p className="text-rose-700">{t('Santé')} : {page.health}</p>}
      {page.message && <p className="rounded-lg bg-emerald-50 p-2 text-emerald-900">{page.message}</p>}
      <p className="text-xs text-slate-500">{page.actorName}</p>
    </li>)}</ul>
    {isEnabled('preschool.pickups') && <>
      <h3 className="mt-4 font-semibold">{t('Personnes autorisées à récupérer l’enfant')}</h3>
      {child.persons.length ? <ul className="text-sm">{child.persons.map((person: any, index: number) => <li key={index}>{person.fullName} · {person.relation}{person.phone ? ` · ${person.phone}` : ''}</li>)}</ul>
        : <p className="text-sm text-slate-500">{t('Aucune autre personne. Contactez le secrétariat pour en ajouter.')}</p>}
      {child.pickups.length > 0 && <><h3 className="mt-4 font-semibold">{t('Dernières sorties')}</h3><ul className="text-sm">{child.pickups.map((log: any, index: number) => <li key={index}>{new Date(log.pickedUpAt).toLocaleString(locale(), { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} — {log.personName}{log.relation ? ` (${log.relation})` : ''}</li>)}</ul></>}
    </>}
  </section>;
}

