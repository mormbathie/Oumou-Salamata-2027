import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Archive, ArchiveRestore, Check, Pencil, Plus, Search, UsersRound, X } from 'lucide-react';
import { classesApi, quranCirclesApi, quranMemorizationApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { t } from '../i18n/index';

const card = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';
const input = 'w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm';
const primary = 'inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50';
const ghost = 'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50';
const errorText = (e: any, fallback: string) => { const message = e?.response?.data?.message; return (Array.isArray(message) ? message.join(' ') : message) || fallback; };

/** Halkhas of the school: the direction creates them, puts pupils in them and entrusts them to an oustaz. */
export function QuranCirclesPage() {
  const { hasRole } = useAuth();
  const direction = hasRole(['ADMIN', 'DIRECTEUR']);
  const [circles, setCircles] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = () => quranCirclesApi.list().then(setCircles).catch(e => setError(errorText(e, t('Chargement impossible.'))));
  useEffect(() => { void load(); }, []);
  const run = async (action: () => Promise<unknown>, done?: string) => {
    setError(''); setNotice('');
    try { await action(); await load(); if (done) setNotice(done); return true; } catch (e) { setError(errorText(e, t('Enregistrement impossible.'))); return false; }
  };

  return <div className="mx-auto max-w-7xl space-y-5">
    <div>
      <h2 className="flex items-center gap-2 text-2xl font-bold text-slate-900"><UsersRound className="h-7 w-7 text-emerald-700" />{t('Halkhas coraniques')}</h2>
      <p className="mt-1 text-sm text-slate-500">{t('Groupes coraniques des élèves, indépendants des classes, et oustaz qui en ont la charge.')}</p>
    </div>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
    <CirclesList circles={circles} direction={direction} run={run} />
    {direction && <AssignPupils circles={circles.filter(c => c.active)} run={run} />}
    {direction && <OustazList circles={circles} run={run} />}
  </div>;
}

type Run = (action: () => Promise<unknown>, done?: string) => Promise<boolean>;

function CirclesList({ circles, direction, run }: { circles: any[]; direction: boolean; run: Run }) {
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (await run(() => quranCirclesApi.create(name), t('Halkha créée.'))) setName('');
  };
  return <section className={card}>
    <h3 className="mb-3 font-semibold text-slate-900">{t('Halkhas')} ({circles.filter(c => c.active).length})</h3>
    {!circles.length && <p className="py-4 text-center text-sm text-slate-500">{direction ? t('Aucune halkha pour le moment : créez la première ci-dessous.') : t('Aucune halkha ne vous est encore confiée.')}</p>}
    <ul className="divide-y divide-slate-100">{circles.map(circle => <li key={circle.id} className={`flex flex-wrap items-center gap-3 py-2.5 ${circle.active ? '' : 'opacity-60'}`}>
      {editing?.id === circle.id ? <form className="flex min-w-0 flex-1 gap-2" onSubmit={async event => { event.preventDefault(); if (await run(() => quranCirclesApi.update(circle.id, { name: editing?.name ?? '' }), t('Halkha renommée.'))) setEditing(null); }}>
        <input autoFocus dir="auto" value={editing?.name ?? ''} onChange={e => setEditing({ id: circle.id, name: e.target.value })} maxLength={120} className={input} aria-label={t('Nom de la halkha')} />
        <button type="submit" className={primary} aria-label={t('Enregistrer')}><Check className="h-4 w-4" /></button>
        <button type="button" onClick={() => setEditing(null)} className={ghost} aria-label={t('Annuler')}><X className="h-4 w-4" /></button>
      </form> : <div className="min-w-0 flex-1">
        <p className="font-semibold text-slate-900" dir="auto">{circle.name}{!circle.active && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">{t('archivée')}</span>}</p>
        <p className="text-xs text-slate-500">{t('{0} élève(s)', [circle.pupils])}{circle.oustaz.length ? ` · ${t('Oustaz')} : ${circle.oustaz.join(', ')}` : ` · ${t('Aucun oustaz')}`}</p>
      </div>}
      {direction && editing?.id !== circle.id && <div className="flex gap-1.5">
        <button type="button" onClick={() => setEditing({ id: circle.id, name: circle.name })} className={ghost} aria-label={t('Renommer')}><Pencil className="h-4 w-4" /></button>
        <button type="button" onClick={() => void run(() => quranCirclesApi.update(circle.id, { active: !circle.active }), circle.active ? t('Halkha archivée.') : t('Halkha rétablie.'))} className={ghost}>
          {circle.active ? <><Archive className="h-4 w-4" />{t('Archiver')}</> : <><ArchiveRestore className="h-4 w-4" />{t('Rétablir')}</>}</button>
      </div>}
    </li>)}</ul>
    {direction && <form onSubmit={create} className="mt-3 flex gap-2">
      <input required dir="auto" value={name} onChange={e => setName(e.target.value)} maxLength={120} placeholder={t('Nom de la nouvelle halkha')} className={input} />
      <button type="submit" className={primary}><Plus className="h-4 w-4" />{t('Créer')}</button>
    </form>}
    {direction && <p className="mt-2 text-xs text-slate-500">{t('Une halkha archivée garde ses élèves et son historique, mais n’est plus proposée.')}</p>}
  </section>;
}

function AssignPupils({ circles, run }: { circles: any[]; run: Run }) {
  const [classes, setClasses] = useState<any[]>([]);
  const [classroomId, setClassroomId] = useState('');
  const [filterCircle, setFilterCircle] = useState('');
  const [pupils, setPupils] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState('');
  const load = () => quranMemorizationApi.overview({ classroomId: classroomId || undefined, quranCircleId: filterCircle || undefined }).then(result => setPupils(result.students)).catch(() => setPupils([]));
  useEffect(() => { classesApi.getAll().then(setClasses).catch(() => setClasses([])); }, []);
  useEffect(() => { setSelected(new Set()); void load(); }, [classroomId, filterCircle]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return pupils.filter(p => !needle || `${p.firstName} ${p.lastName} ${p.matricule}`.toLocaleLowerCase().includes(needle));
  }, [pupils, search]);
  const toggle = (id: string) => setSelected(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const allShown = shown.length > 0 && shown.every(p => selected.has(p.id));
  const assign = async () => {
    const circleId = target === '__NONE__' ? null : target;
    const name = circles.find(c => c.id === circleId)?.name;
    if (await run(() => quranCirclesApi.assignPupils(circleId, [...selected]), circleId ? t('{0} élève(s) mis dans « {1} ».', [selected.size, name]) : t('{0} élève(s) retiré(s) de leur halkha.', [selected.size]))) { setSelected(new Set()); await load(); }
  };
  return <section className={card}>
    <h3 className="mb-1 font-semibold text-slate-900">{t('Affecter des élèves')}</h3>
    <p className="mb-3 text-xs text-slate-500">{t('Cochez les élèves, choisissez la halkha, puis validez. La classe de l’élève ne change pas.')}</p>
    <div className="mb-3 grid gap-2 sm:grid-cols-3">
      <select aria-label={t('Classe')} value={classroomId} onChange={e => setClassroomId(e.target.value)} className={input}><option value="">{t('Toutes les classes')}</option>{classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <select aria-label={t('Halkha actuelle')} value={filterCircle} onChange={e => setFilterCircle(e.target.value)} className={input}><option value="">{t('Toutes les halkhas')}</option><option value="__NONE__">{t('Sans halkha')}</option>{circles.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <label className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" /><input value={search} onChange={e => setSearch(e.target.value)} placeholder={t('Nom, matricule…')} className={`${input} pl-8`} /></label>
    </div>
    <div className="max-h-[420px] overflow-auto rounded-xl border border-slate-100">
      <table className="w-full text-sm">
        <thead className="sticky top-0 bg-slate-50 text-xs text-slate-600"><tr>
          <th className="w-10 px-3 py-2"><input type="checkbox" aria-label={t('Tout cocher')} checked={allShown} onChange={() => setSelected(current => { const next = new Set(current); shown.forEach(p => allShown ? next.delete(p.id) : next.add(p.id)); return next; })} /></th>
          <th className="px-3 py-2 text-left">{t('Élève')}</th><th className="px-3 py-2 text-left">{t('Classe')}</th><th className="px-3 py-2 text-left">{t('Halkha')}</th></tr></thead>
        <tbody className="divide-y divide-slate-100">{shown.map(p => <tr key={p.id} onClick={() => toggle(p.id)} className={`cursor-pointer ${selected.has(p.id) ? 'bg-emerald-50' : 'hover:bg-slate-50'}`}>
          <td className="px-3 py-2"><input type="checkbox" aria-label={`${p.firstName} ${p.lastName}`} checked={selected.has(p.id)} onChange={() => toggle(p.id)} onClick={e => e.stopPropagation()} /></td>
          <td className="px-3 py-2 font-medium text-slate-900">{p.lastName} {p.firstName}<span className="ml-2 font-mono text-[11px] text-slate-400">{p.matricule}</span></td>
          <td className="px-3 py-2 text-slate-600">{p.classroom?.name || '—'}</td>
          <td className="px-3 py-2 text-slate-600" dir="auto">{p.quranCircle?.name || '—'}</td>
        </tr>)}{!shown.length && <tr><td colSpan={4} className="p-6 text-center text-slate-500">{t('Aucun élève ne correspond.')}</td></tr>}</tbody>
      </table>
    </div>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <span className="text-sm text-slate-600">{t('{0} élève(s) coché(s)', [selected.size])}</span>
      <select aria-label={t('Halkha de destination')} value={target} onChange={e => setTarget(e.target.value)} className="min-w-48 flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm sm:flex-none">
        <option value="">{t('Choisir la halkha…')}</option>{circles.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}<option value="__NONE__">{t('Retirer de leur halkha')}</option></select>
      <button type="button" disabled={!selected.size || !target} onClick={() => void assign()} className={primary}><Check className="h-4 w-4" />{t('Valider')}</button>
    </div>
  </section>;
}

function OustazList({ circles, run }: { circles: any[]; run: Run }) {
  const [rows, setRows] = useState<any[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<string[]>([]);
  const load = () => quranCirclesApi.oustaz().then(setRows).catch(() => setRows([]));
  useEffect(() => { void load(); }, [circles]);
  const names = (ids: string[]) => ids.map(id => circles.find(c => c.id === id)?.name).filter(Boolean).join(', ');
  return <section className={card}>
    <h3 className="mb-1 font-semibold text-slate-900">{t('Oustaz')}</h3>
    <p className="mb-3 text-xs text-slate-500">{t('Comptes ayant le rôle Oustaz (page Utilisateurs). Chacun voit les élèves des halkhas qui lui sont confiées, sans les informations des familles.')}</p>
    {!rows.length && <p className="py-4 text-center text-sm text-slate-500">{t('Aucun compte Oustaz : donnez ce rôle à un compte depuis la page Utilisateurs.')}</p>}
    <ul className="divide-y divide-slate-100">{rows.map(row => <li key={row.id} className="py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1"><p className="font-semibold text-slate-900">{row.name}</p><p className="text-xs text-slate-500" dir="auto">{row.circleIds.length ? names(row.circleIds) : t('Aucune halkha confiée')}</p></div>
        {editing !== row.id && <button type="button" onClick={() => { setEditing(row.id); setDraft(row.circleIds); }} className={ghost}><Pencil className="h-4 w-4" />{t('Modifier')}</button>}
      </div>
      {editing === row.id && <div className="mt-2 rounded-xl bg-slate-50 p-3">
        <div className="grid gap-1.5 sm:grid-cols-2">{circles.filter(c => c.active || draft.includes(c.id)).map(c => <label key={c.id} className="flex items-center gap-2 text-sm text-slate-700" dir="auto">
          <input type="checkbox" checked={draft.includes(c.id)} onChange={e => setDraft(current => e.target.checked ? [...current, c.id] : current.filter(id => id !== c.id))} />{c.name}</label>)}</div>
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" onClick={() => setEditing(null)} className={ghost}>{t('Annuler')}</button>
          <button type="button" onClick={async () => { if (await run(() => quranCirclesApi.assignOustaz(row.id, draft), t('Halkhas de l’oustaz enregistrées.'))) { setEditing(null); await load(); } }} className={primary}>{t('Enregistrer')}</button>
        </div>
      </div>}
    </li>)}</ul>
  </section>;
}
