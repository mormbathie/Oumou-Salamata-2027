import {useFeeSettings} from '../fees/FeeProvider';
import { programs, programFor } from '../config/school';
import { t } from "../i18n/index";
import React, { useEffect, useState } from 'react';
import {
  Settings,
  BookOpen,
  School,
  Plus,
  Users,
  CheckCircle2,
  Pencil,
  Trash2,
  X
} from 'lucide-react';
import { classesApi } from '../services/api';
import { ClassGroupsModal } from '../components/ClassGroupsModal';
import { ArabicClassesSection } from '../components/ArabicClassesSection';
import { useAuth } from '../auth/AuthContext';

export const ClassesPage: React.FC = () => {
  const {data:feeData,refresh:refreshFees}=useFeeSettings();
  const { hasRole } = useAuth();
  const canManage = hasRole(['ADMIN', 'DIRECTEUR']);
  const [teachers, setTeachers] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showClassModal, setShowClassModal] = useState(false);
  const [editingClassId, setEditingClassId] = useState<string | null>(null);
  // Class shared by several teachers (girls / boys…): its groups window.
  const [groupsOf, setGroupsOf] = useState<string | null>(null);
  const [savingClass, setSavingClass] = useState(false);
  const [classForm, setClassForm] = useState({
    name: '',
    level: 'CI',
    capacity: 30,
    monthlyTuition: programs.find(p=>p.id==='ELEMENTARY')!.monthlyTuition,
    registrationFee: programs.find(p=>p.id==='ELEMENTARY')!.registrationFee,
    teacherId: '',
    program: 'ELEMENTARY',
  });

  // Subject Modal
  const [showSubjectModal, setShowSubjectModal] = useState(false);
  const [editingSubjectId, setEditingSubjectId] = useState<string | null>(null);
  const [subName, setSubName] = useState('');
  const [subCode, setSubCode] = useState('');
  const [subCoeff, setSubCoeff] = useState(1.0);
  const [subMax, setSubMax] = useState(20);
  const [subLevel, setSubLevel] = useState('');
  const [subDomain, setSubDomain] = useState('');
  const [subOrder, setSubOrder] = useState(0);
  const [subTrack, setSubTrack] = useState('FR');
  const openSubject = (subject?: any) => {
    setEditingSubjectId(subject?.id || null);
    setSubName(subject?.name || '');
    setSubCode(subject?.code || '');
    setSubCoeff(subject?.coefficient ?? 1);
    setSubMax(subject?.maxScore ?? 20);
    setSubLevel(subject?.level || '');
    setSubDomain(subject?.domain || '');
    setSubOrder(subject?.sortOrder ?? 0);
    setSubTrack(subject?.track || 'FR');
    setShowSubjectModal(true);
  };

  const loadData = async () => {
    try {
      setLoading(true);
      const [cls, subs, teacherList] = await Promise.all([
        classesApi.getAll(), classesApi.getSubjects(), canManage ? classesApi.getTeachers() : Promise.resolve([]),
      ]);
      setClasses(cls);
      setSubjects(subs);
      setTeachers(teacherList);
    } catch (err) {
      console.error('Failed to load classes:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleAssignTeacher = async (classId: string, teacherId: string) => {
    try {
      await classesApi.update(classId, { teacherId: teacherId || null });
      await loadData();
    } catch (err: any) {
      alert(t("Impossible d’affecter l’enseignant : {0}", [err.response?.data?.message || err.message]));
    }
  };

  // Other teachers of the class (Arabic, Quran, sport…), besides the main teacher.
  const toggleCoTeacher = async (classroom: any, teacherId: string) => {
    const current: string[] = (classroom.coTeachers || []).map((row: any) => row.userId);
    const next = current.includes(teacherId) ? current.filter((id) => id !== teacherId) : [...current, teacherId];
    try {
      await classesApi.update(classroom.id, { coTeacherIds: next });
      await loadData();
    } catch (err: any) {
      alert(t("Impossible d’affecter l’enseignant : {0}", [err.response?.data?.message || err.message]));
    }
  };

  // The English teacher of CI, CP, CE1 marks only "Anglais" in those classes.
  const setCoTeacherSubject = async (classroom: any, teacherId: string, subject: string) => {
    try {
      await classesApi.setTeacherSubject(classroom.id, teacherId, subject || null);
      await loadData();
    } catch (err: any) {
      alert(t("Impossible d’affecter l’enseignant : {0}", [err.response?.data?.message || err.message]));
    }
  };
  const levelSubjectNames = (level: string) => [...new Set(subjects.filter((s) => (s.track || 'FR') === 'FR' && (!s.level || s.level === level)).map((s) => String(s.name)))];

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        name: subName,
        code: subCode,
        coefficient: Number(subCoeff),
        maxScore: Number(subMax),
        level: subLevel || null,
        domain: subDomain || null,
        sortOrder: Number(subOrder) || 0,
        track: subTrack,
      };
      if (editingSubjectId) await classesApi.updateSubject(editingSubjectId, payload);
      else await classesApi.createSubject(payload);
      setShowSubjectModal(false);
      setEditingSubjectId(null);
      await loadData();
    } catch (err: any) {
      alert(t("Error: {0}", [err.response?.data?.message || err.message]));
    }
  };

  const handleCreateClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingClass(true);
    try {
      const payload = {
        ...classForm,
        name: classForm.name.trim(),
        capacity: Number(classForm.capacity),
        monthlyTuition: Number(classForm.monthlyTuition),
        registrationFee: Number(classForm.registrationFee),
        teacherId: classForm.teacherId || null,
      };
      if (editingClassId && feeData.revision>0) {delete (payload as any).registrationFee;delete (payload as any).monthlyTuition;}
      if (editingClassId) await classesApi.update(editingClassId, payload);
      else await classesApi.create(payload);
      await refreshFees();
      setShowClassModal(false);
      setEditingClassId(null);
      setClassForm({
        name: '',
        level: 'CI',
        capacity: 30,
        monthlyTuition: programs.find(p=>p.id==='ELEMENTARY')!.monthlyTuition,
        registrationFee: programs.find(p=>p.id==='ELEMENTARY')!.registrationFee,
        teacherId: '',
        program: 'ELEMENTARY',
      });
      await loadData();
    } catch (err: any) {
      alert(t("Error creating the class: ") + (err.response?.data?.message || err.message));
    } finally {
      setSavingClass(false);
    }
  };

  const editClass = (classroom: any) => {
    setEditingClassId(classroom.id);
    setClassForm({ name: classroom.name, level: classroom.level, capacity: classroom.capacity, monthlyTuition: classroom.monthlyTuition, registrationFee: classroom.effectiveRegistrationFee ?? classroom.registrationFee, teacherId: classroom.teacherId || '', program: classroom.program || programFor(classroom).id });
    setShowClassModal(true);
  };

  const editSubject = (subject: any) => openSubject(subject);
  // Only a subject without marks can be removed (the server refuses otherwise, so no mark is ever lost).
  const deleteSubject = async (subject: any) => {
    if (!window.confirm(t('Supprimer la matière {0} ({1}) ? Elle ne sera plus proposée pour les notes ni sur les bulletins.', [subject.name, subject.code]))) return;
    try {
      await classesApi.deleteSubject(subject.id);
      setSubjects((current) => current.filter((row) => row.id !== subject.id));
    } catch (err: any) { alert(err.response?.data?.message || err.message); }
  };
  const classLevels = [...new Set(classes.map((c: any) => c.level).filter(Boolean))].sort();

  return (
    <div className="space-y-6">
      {/* Title */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800">{t("Classes & Subjects Taught")}</h2>
          <p className="text-xs text-slate-500">
            {t("Primary school structure (CI, CP, CE1, CE2, CM1, CM2)")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canManage && <button
            onClick={() => { setEditingClassId(null); setClassForm({ name: '', level: 'CI', capacity: 30, monthlyTuition: programs.find(p=>p.id==='ELEMENTARY')!.monthlyTuition, registrationFee: programs.find(p=>p.id==='ELEMENTARY')!.registrationFee, teacherId: '', program: 'ELEMENTARY' }); setShowClassModal(true); }}
            className="inline-flex items-center space-x-2 bg-white hover:bg-emerald-50 text-emerald-700 border border-emerald-200 px-4 py-2.5 rounded-xl font-medium text-sm transition"
          >
            <School className="w-4 h-4" />
            <span>{t("Create a class")}</span>
          </button>}
          {canManage && <button
            onClick={() => openSubject()}
            className="inline-flex items-center space-x-2 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2.5 rounded-xl font-medium text-sm shadow-md transition"
          >
            <Plus className="w-4 h-4" />
            <span>{t("Add a Subject")}</span>
          </button>}
        </div>
      </div>

      {/* Primary Classes Cards */}
      <div>
        <h3 className="text-sm font-bold text-slate-700 mb-3 uppercase tracking-wider">
          {t("Primary School Classes")}</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {classes.length === 0 ? (
            <div className="md:col-span-2 lg:col-span-3 rounded-xl border border-dashed border-emerald-300 bg-emerald-50/60 p-8 text-center">
              <School className="w-8 h-8 text-emerald-600 mx-auto mb-3" />
              <p className="font-semibold text-slate-800">{t("No classes have been created yet.")}</p>
              <p className="text-xs text-slate-500 mt-1">{t("Create a class before assigning students.")}</p>
              {canManage && <button
                type="button"
                onClick={() => setShowClassModal(true)}
                className="mt-4 inline-flex items-center space-x-2 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-lg text-xs font-semibold"
              >
                <Plus className="w-4 h-4" />
                <span>{t("Create the first class")}</span>
              </button>}
            </div>
          ) : classes.map((c) => (
            <div
              key={c.id}
              className="bg-white rounded-xl border border-slate-200 p-5 shadow-xs hover:shadow-md transition space-y-4"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono font-bold bg-emerald-50 text-emerald-800 px-2 py-0.5 rounded">
                  {t("Niveau")}{c.level}
                </span>
                <span className="text-xs text-slate-500 font-medium">
                  {c._count?.enrollments || 0} / {c.capacity} {t("Students")}</span>
              </div>

              <div>
                <h4 className="font-bold text-base text-slate-800">{c.name}</h4>
                <p className="text-xs text-slate-500">
                  {t("Class teacher:")}{c.teacher ? `${c.teacher.firstName} ${c.teacher.lastName}` : t("No teacher assigned")}
                </p>
                {c.coTeachers?.length > 0 && <p className="mt-0.5 text-xs text-slate-500">{t("Other teachers: {0}", [c.coTeachers.map((row: any) => `${row.user.firstName} ${row.user.lastName}${row.subject ? ` (${row.subject})` : ''}`).join(', ')])}</p>}
              </div>
              {c.groups?.length > 0 && <div className="flex flex-wrap gap-1.5">{c.groups.map((group: any) => <span key={group.id} className="rounded-full bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-800">{group.name} · {group._count?.enrollments ?? 0} · {group.teacher ? `${group.teacher.firstName} ${group.teacher.lastName}` : t('sans enseignant')}</span>)}</div>}
              {canManage && <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => editClass(c)} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"><Pencil className="h-3.5 w-3.5" />{t("Edit class")}</button>
                <button type="button" onClick={() => setGroupsOf(c.id)} className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 px-3 py-2 text-xs font-semibold text-violet-800 hover:bg-violet-50"><Users className="h-3.5 w-3.5" />{t('Groupes')}{c.groups?.length ? ` (${c.groups.length})` : ''}</button>
              </div>}

              {canManage && <label className="block text-xs font-medium text-slate-600">{t("Assign a teacher")}<select value={c.teacherId || ''} onChange={(event) => void handleAssignTeacher(c.id, event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white p-2 text-xs"><option value="">{t("No teacher")}</option>{teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.firstName} {teacher.lastName} · {teacher.email || teacher.phone || teacher.username}</option>)}</select></label>}
              {canManage && teachers.some((teacher) => teacher.id !== c.teacherId) && <details className="rounded-lg border border-slate-200 p-2 text-xs">
                <summary className="cursor-pointer font-medium text-slate-600">{t("Other teachers of the class ({0}) — Arabic, Quran, sport…", [c.coTeachers?.length || 0])}</summary>
                <div className="mt-2 grid gap-1">{teachers.filter((teacher) => teacher.id !== c.teacherId).map((teacher) => { const row = (c.coTeachers || []).find((item: any) => item.userId === teacher.id); return <div key={teacher.id} className="flex min-h-9 flex-wrap items-center gap-2"><label className="flex flex-1 items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-emerald-600" checked={Boolean(row)} onChange={() => void toggleCoTeacher(c, teacher.id)} />{teacher.firstName} {teacher.lastName}</label>{row && <select aria-label={t('Matière notée par {0}', [`${teacher.firstName} ${teacher.lastName}`])} value={row.subject || ''} onChange={(event) => void setCoTeacherSubject(c, teacher.id, event.target.value)} className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs"><option value="">{t('Toutes les matières')}</option>{levelSubjectNames(c.level).map((name) => <option key={name} value={name}>{t('Seulement : {0}', [name])}</option>)}</select>}</div>; })}</div>
                <p className="mt-2 text-[11px] text-slate-500">{t('Un professeur limité à une matière (ex. Anglais) ne voit et ne note que cette matière ; le bulletin reste fait par le professeur titulaire.')}</p>
              </details>}

              <div className="bg-slate-50 p-3 rounded-lg border border-slate-100 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-slate-500">{t("Initial amount:")}</span>
                  <span className="font-bold text-slate-800">{(c.effectiveRegistrationFee ?? c.registrationFee).toLocaleString()} {t("FCFA")}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{t("Monthly tuition:")}</span>
                  <span className="font-bold text-emerald-700">{c.monthlyTuition.toLocaleString()} {t("FCFA / mois")}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Arabic classes, before the subjects */}
      {canManage && <ArabicClassesSection teachers={teachers} levels={[...new Set(['CI', 'CP', 'CE1', 'CE2', 'CM1', 'CM2', ...classLevels])]} />}

      {/* Subjects Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-bold text-sm text-slate-800">{t("Matières et barèmes")}</h3>
          <span className="text-xs text-slate-500">{subjects.length} {t("subjects configured")}</span>
        </div>
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-100/60 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider">
            <tr>
              <th className="px-5 py-3">{t("Code")}</th>
              <th className="px-4 py-3">{t("Subject")}</th>
              <th className="px-4 py-3">{t("Langue")}</th>
              <th className="px-4 py-3">{t("Niveau")}</th>
              <th className="px-4 py-3 text-center">{t("Barème")}</th>
              <th className="px-4 py-3 text-center">{t("Coefficient Officiel")}</th>
              <th className="px-5 py-3 text-right">{t("Actions")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {subjects.map((sub) => (
              <tr key={sub.id} className="hover:bg-slate-50">
                <td className="px-5 py-3 font-mono font-bold text-emerald-800">{sub.code}</td>
                <td className="px-4 py-3 font-semibold text-slate-800">{sub.name}{sub.domain ? <span className="block text-[10px] font-normal text-slate-500">{sub.domain}</span> : null}</td>
                <td className="px-4 py-3"><span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${sub.track === 'AR' ? 'bg-amber-50 text-amber-800' : 'bg-sky-50 text-sky-800'}`}>{sub.track === 'AR' ? t("Arabe") : t("Français")}</span></td>
                <td className="px-4 py-3 text-slate-600">{sub.level || t("Tous niveaux")}</td>
                <td className="px-4 py-3 text-center font-bold text-slate-700">{t("sur {0}", [sub.maxScore ?? 20])}</td>
                <td className="px-4 py-3 text-center font-bold text-slate-700">{sub.coefficient}</td>
                <td className="px-5 py-3 text-right">
                  {canManage ? <span className="inline-flex gap-1.5"><button type="button" onClick={() => editSubject(sub)} className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-emerald-800 hover:bg-emerald-50"><Pencil className="h-3 w-3" />{t("Edit")}</button><button type="button" onClick={() => void deleteSubject(sub)} aria-label={t('Supprimer la matière {0}', [sub.code])} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2 py-1 text-rose-700 hover:bg-rose-50"><Trash2 className="h-3 w-3" />{t("Supprimer")}</button></span> : <span className="inline-flex items-center gap-1 text-emerald-800"><CheckCircle2 className="h-3 w-3" />{t("Active")}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {groupsOf && canManage && <ClassGroupsModal classroomId={groupsOf} onClose={() => setGroupsOf(null)} onSaved={() => void loadData()} />}

      {/* Modal: Create a class */}
      {showClassModal && canManage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-slate-800">{editingClassId ? t("Edit class") : t("Create a class")}</h3>
                <p className="text-xs text-slate-500 mt-1">{t("The class will belong to the current school year.")}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowClassModal(false)}
                className="text-slate-400 hover:bg-slate-100 p-1 rounded-lg"
                aria-label={t("Close")}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateClass} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="font-medium text-slate-700 block mb-1">{t("Class name *")}</label>
                  <input
                    type="text"
                    required
                    maxLength={80}
                    placeholder="Ex : CI A"
                    value={classForm.name}
                    onChange={(e) => setClassForm((prev) => ({ ...prev, name: e.target.value }))}
                    className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="sm:col-span-2"><label className="mb-1 block font-medium text-slate-700">{t('School programme')}</label><select value={classForm.program} onChange={e=>{ const plan=programs.find(p=>p.id===e.target.value)!; setClassForm(prev=>({...prev,program:plan.id,level:plan.levels.includes(prev.level)?prev.level:plan.levels[0],registrationFee:plan.registrationFee,monthlyTuition:plan.monthlyTuition})); }} className="w-full rounded-lg border border-slate-200 bg-white p-2.5">{programs.map(p=><option key={p.id} value={p.id}>{t(p.label)} · {t(p.hours)}</option>)}</select><p className="mt-1 text-xs text-slate-500">{editingClassId&&feeData.revision>0?'Les prix se règlent dans Administration → Paramètres des tarifs.':t('Selecting a programme fills in its published fees. You may adjust them before saving.')}</p></div>
                <div>
                  <label className="font-medium text-slate-700 block mb-1">{t("Niveau *")}</label>
                  <select
                    required
                    value={classForm.level}
                    onChange={(e) => setClassForm((prev) => ({ ...prev, level: e.target.value }))}
                    className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="TPS">{t('Très petite section')}</option><option value="PS">{t('Petite section')}</option><option value="MS">{t('Moyenne section')}</option><option value="GS">{t('Grande section')}</option><option value="DAARA">{t('Daara')}</option>
                    <option value="CI">{t("CI")}</option>
                    <option value="CP">{t("CP")}</option>
                    <option value="CE1">{t("CE1")}</option>
                    <option value="CE2">{t("CE2")}</option>
                    <option value="CM1">{t("CM1")}</option>
                    <option value="CM2">{t("CM2")}</option>
                  </select>
                </div>

                <div>
                  <label className="font-medium text-slate-700 block mb-1">{t("Effectif maximal *")}</label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={classForm.capacity}
                    onChange={(e) => setClassForm((prev) => ({ ...prev, capacity: Number(e.target.value) }))}
                    className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="font-medium text-slate-700 block mb-1">{t("Enseignant responsable")}</label>
                  <select value={classForm.teacherId} onChange={(e) => setClassForm((prev) => ({ ...prev, teacherId: e.target.value }))} className="w-full rounded-lg border border-slate-200 bg-white p-2.5 focus:ring-2 focus:ring-emerald-500">
                    <option value="">{t("Affecter plus tard")}</option>
                    {teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.firstName} {teacher.lastName} · {teacher.email || teacher.phone || teacher.username}</option>)}
                  </select>
                  {teachers.length === 0 && <p className="mt-1 text-[11px] text-slate-400">{t("Create a user with the Teacher role in User Management.")}</p>}
                </div>

                <div>
                  <label className="font-medium text-slate-700 block mb-1">{t("Initial amount to invoice (FCFA)")}</label>
                  <input
                    type="number"
                    min="0"
                    disabled={!!editingClassId&&feeData.revision>0}
                    value={classForm.registrationFee}
                    onChange={(e) => setClassForm((prev) => ({ ...prev, registrationFee: Number(e.target.value) }))}
                    className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                  />
                </div>

                <div>
                  <label className="font-medium text-slate-700 block mb-1">{t("Monthly tuition (FCFA)")}</label>
                  <input
                    type="number"
                    min="0"
                    disabled={!!editingClassId&&feeData.revision>0}
                    value={classForm.monthlyTuition}
                    onChange={(e) => setClassForm((prev) => ({ ...prev, monthlyTuition: Number(e.target.value) }))}
                    className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                {t("If there is no school year yet, it will be created with the first class.")}</p>

              <div className="pt-3 border-t border-slate-100 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setShowClassModal(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50"
                >
                  {t("Cancel")}</button>
                <button
                  type="submit"
                  disabled={savingClass}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium shadow-md disabled:opacity-50"
                >
                  {savingClass ? t("Saving…") : editingClassId ? t("Save") : t("Create class")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Add Subject */}
      {showSubjectModal && canManage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full">
            <div className="p-6 border-b border-slate-100 flex items-center justify-between">
              <h3 className="font-bold text-base text-slate-800">{editingSubjectId ? t("Edit subject") : t("Add subject")}</h3>
              <button onClick={() => setShowSubjectModal(false)} className="text-slate-400 hover:bg-slate-100 p-1 rounded-lg">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubject} className="p-6 space-y-4 text-xs">
              <div>
                <label className="font-medium text-slate-700 block mb-1">{t("Subject name *")}</label>
                <input
                  type="text"
                  required
                  placeholder={t("Example: Science")}
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="font-medium text-slate-700 block mb-1">{t("Short code *")}</label>
                <input
                  type="text"
                  required
                  placeholder="Ex: EVEIL"
                  value={subCode}
                  onChange={(e) => setSubCode(e.target.value)}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="col-span-2">
                  <label className="font-medium text-slate-700 block mb-1">{t("Langue *")}</label>
                  <select value={subTrack} onChange={(e) => setSubTrack(e.target.value)} className="w-full p-2.5 border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-emerald-500">
                    <option value="FR">{t("Français — notée dans la classe de français")}</option>
                    <option value="AR">{t("Arabe — notée dans la classe d’arabe")}</option>
                  </select>
                </div>
                <div>
                  <label className="font-medium text-slate-700 block mb-1">{t("Barème (noté sur) *")}</label>
                  <input type="number" step="1" min="1" max="1000" required value={subMax} onChange={(e) => setSubMax(Number(e.target.value))} className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500" />
                </div>
                <div>
                  <label className="font-medium text-slate-700 block mb-1">{t("Niveau")}</label>
                  <select value={subLevel} onChange={(e) => setSubLevel(e.target.value)} className="w-full p-2.5 border border-slate-200 rounded-lg bg-white focus:ring-2 focus:ring-emerald-500">
                    <option value="">{t("Tous niveaux")}</option>
                    {[...new Set([...classLevels, subLevel].filter(Boolean))].map((level) => <option key={level} value={level}>{level}</option>)}
                  </select>
                </div>
                <div>
                  <label className="font-medium text-slate-700 block mb-1">{t("Domaine (facultatif)")}</label>
                  <input type="text" placeholder={t("Ex : Mathématiques")} value={subDomain} onChange={(e) => setSubDomain(e.target.value)} className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500" />
                </div>
                <div>
                  <label className="font-medium text-slate-700 block mb-1">{t("Ordre sur le bulletin")}</label>
                  <input type="number" step="1" value={subOrder} onChange={(e) => setSubOrder(Number(e.target.value))} className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500" />
                </div>
              </div>

              <div>
                <label className="font-medium text-slate-700 block mb-1">{t("Coefficient *")}</label>
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="10"
                  required
                  value={subCoeff}
                  onChange={(e) => setSubCoeff(Number(e.target.value))}
                  className="w-full p-2.5 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="pt-3 border-t border-slate-100 flex justify-end space-x-3">
                <button
                  type="button"
                  onClick={() => setShowSubjectModal(false)}
                  className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50"
                >
                  {t("Cancel")}</button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-medium shadow-md"
                >
                  {editingSubjectId ? t("Save") : t("Add")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
