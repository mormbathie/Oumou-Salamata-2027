import { printReportCard, downloadReportCardPdf, arabicAppreciation, printReportCards, downloadReportCardsPdf } from '../utils/reportCard';
import { SchoolHeader } from '../components/SchoolHeader';
import { t, locale } from "../i18n/index";
import React, { useEffect, useState } from 'react';
import {
  FileSpreadsheet,
  Award,
  Printer,
  Download,
  Save,
  CheckCircle2,
  Sparkles,
  School,
  X,
  FileText,
  Lock,
  LockOpen
} from 'lucide-react';
import { gradesApi, classesApi, arabicClassesApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';

export const GradesPage: React.FC = () => {
  // French classes or Arabic classes (CI arabe…): Arabic subjects are marked in the pupil's Arabic class.
  const [track, setTrack] = useState<'FR' | 'AR'>('FR');
  const [frClasses, setFrClasses] = useState<any[]>([]);
  const [arClasses, setArClasses] = useState<any[]>([]);
  const classes = track === 'AR' ? arClasses : frClasses;
  const [subjects, setSubjects] = useState<any[]>([]);
  const [selectedClass, setSelectedClass] = useState<string>('');
  const [selectedSubject, setSelectedSubject] = useState<string>('');
  const [selectedTerm, setSelectedTerm] = useState<string>('TRIMESTRE_1');
  const [examKind, setExamKind] = useState<string>('COMPOSITION');
  const [examNumber, setExamNumber] = useState<number>(1);
  const examType = `${examKind}_${examNumber}`;
  const [termGrades, setTermGrades] = useState<any[]>([]);

  // Mode
  const [downloading, setDownloading] = useState(false);
  const [activeTab, setActiveTab] = useState<'entry' | 'report_cards'>('entry');

  // Data
  const [classDetails, setClassDetails] = useState<any>(null);
  const [gradesInput, setGradesInput] = useState<Record<string, { score: string; remarks: string }>>({});
  const [classReportCards, setClassReportCards] = useState<any[]>([]);
  const [selectedReportCard, setSelectedReportCard] = useState<any>(null);
  // An Arabic report card is shown in Arabic, right to left (figures stay 0-9).
  const isArabicCard = selectedReportCard?.track === 'AR';
  const L = (french: string, arabic: string) => (isArabicCard ? arabic : french);
  const [showReportCardModal, setShowReportCardModal] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    Promise.all([classesApi.getAll().catch(() => []), arabicClassesApi.list().catch(() => [])]).then(([fr, ar]) => {
      setFrClasses(fr);
      setArClasses(ar);
      // A teacher who only teaches Arabic starts on his Arabic classes.
      const start = fr.length === 0 && ar.length > 0 ? 'AR' : 'FR';
      setTrack(start);
      const first = (start === 'AR' ? ar : fr)[0];
      if (first) setSelectedClass(first.id);
    });
    classesApi.getSubjects().then(setSubjects);
  }, []);

  const switchTrack = (next: 'FR' | 'AR') => {
    if (next === track) return;
    setTrack(next);
    setClassDetails(null);
    setSelectedClass(((next === 'AR' ? arClasses : frClasses)[0]?.id) || '');
  };
  // The class sent to the server: a French class or an Arabic class.
  const where = track === 'AR' ? { arabicClassId: selectedClass } : { classroomId: selectedClass };

  // Marks of the class for the term closed by the direction: shown read-only until unlocked.
  const { hasRole } = useAuth();
  const canLock = hasRole(['ADMIN', 'DIRECTEUR']);
  const [gradeLock, setGradeLock] = useState<{ locked: boolean; lockedByName?: string; lockedAt?: string } | null>(null);
  const [lockBusy, setLockBusy] = useState(false);
  useEffect(() => {
    setGradeLock(null);
    if (!selectedClass || !selectedTerm) return;
    let current = true;
    gradesApi.lockState({ ...(track === 'AR' ? { arabicClassId: selectedClass } : { classroomId: selectedClass }), term: selectedTerm })
      .then((state) => { if (current) setGradeLock(state); }).catch(() => undefined);
    return () => { current = false; };
  }, [selectedClass, selectedTerm, track]);
  const locked = Boolean(gradeLock?.locked);
  const toggleLock = async () => {
    if (!canLock || lockBusy || !selectedClass) return;
    const next = !locked;
    if (!window.confirm(next
      ? t('Verrouiller les notes de cette classe pour ce trimestre ? Plus personne ne pourra les modifier tant qu’elles ne sont pas déverrouillées.')
      : t('Déverrouiller les notes de cette classe pour ce trimestre ? Les professeurs pourront de nouveau les modifier.'))) return;
    setLockBusy(true);
    try { setGradeLock(await gradesApi.setLock({ ...where, term: selectedTerm, locked: next })); }
    catch (err: any) { alert(err.response?.data?.message || err.message); }
    finally { setLockBusy(false); }
  };

  // Only the subjects of the class's level (or of every level) are offered.
  const classLevel = classes.find((c) => c.id === selectedClass)?.level;
  // A teacher of one subject only in this class (the English teacher: "Anglais") marks that subject only, and makes no report card.
  const onlySubject: string | null = track === 'FR' ? (classes.find((c) => c.id === selectedClass)?.onlySubject || null) : null;
  const sameName = (a: unknown, b: string) => String(a || '').trim().toLowerCase() === b.trim().toLowerCase();
  const classSubjects = subjects.filter((s) => (s.track || 'FR') === track && (!s.level || s.level === classLevel) && (!onlySubject || sameName(s.name, onlySubject)));
  const subject = classSubjects.find((s) => s.id === selectedSubject);
  const maxScore = subject?.maxScore ?? 20;
  useEffect(() => {
    if (classSubjects.length && !classSubjects.some((s) => s.id === selectedSubject)) setSelectedSubject(classSubjects[0].id);
    if (!classSubjects.length && selectedSubject) setSelectedSubject('');
  }, [subjects, selectedClass, classes, track]);

  const kindLabels: Record<string, string> = { COMPOSITION: 'Composition', DEVOIR: 'Devoir', EXERCICE: 'Exercice', INTERRO: 'Interrogation' };
  const assessmentLabel = (type: string) => {
    const [kind, number] = String(type || '').split('_');
    return `${t(kindLabels[kind] || kind)} ${number || 1}`;
  };
  // Assessments already entered for this class, subject and term, with how many marks each.
  const enteredAssessments = Object.entries(termGrades.reduce((acc: Record<string, number>, g: any) => ({ ...acc, [g.examType]: (acc[g.examType] || 0) + 1 }), {} as Record<string, number>) as Record<string, number>)
    .sort(([a], [b]) => a.localeCompare(b, 'fr', { numeric: true }));

  const loadClassData = async () => {
    if (!selectedClass) { setClassDetails(null); setClassReportCards([]); return; }
    try {
      setLoading(true);
      const details = track === 'AR'
        ? await arabicClassesApi.get(selectedClass).then((room: any) => ({ ...room, enrollments: room.students.map((student: any) => ({ studentId: student.id, student })) }))
        : await classesApi.getOne(selectedClass);
      setClassDetails(details);

      // Load existing grades for this class, subject, term
      if (selectedSubject) {
        const existingGrades = await gradesApi.getGrades({
          ...where,
          subjectId: selectedSubject,
          term: selectedTerm,
        });
        setTermGrades(existingGrades);

        const initialInputs: Record<string, { score: string; remarks: string }> = {};
        for (const enr of details.enrollments || []) {
          const g = existingGrades.find((item: any) => item.studentId === enr.studentId && item.examType === examType);
          initialInputs[enr.studentId] = {
            score: g ? String(g.score) : '',
            remarks: g?.remarks || '',
          };
        }
        setGradesInput(initialInputs);
      } else {
        setTermGrades([]);
        setGradesInput({});
      }

      // Load report cards for this class (made by the class teacher, not by a teacher of one subject only)
      if (onlySubject) setClassReportCards([]);
      else try {
        const rcs = await gradesApi.getClassReportCards({
          ...where,
          term: selectedTerm,
        });
        setClassReportCards(rcs);
      } catch (e) {
        setClassReportCards([]);
      }
    } catch (err) {
      console.error('Error loading class data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadClassData();
  }, [selectedClass, selectedSubject, selectedTerm, examType, track]);

  const handleScoreChange = (studentId: string, value: string) => {
    setGradesInput((prev) => ({
      ...prev,
      [studentId]: {
        ...prev[studentId],
        score: value,
      },
    }));
  };

  const handleRemarksChange = (studentId: string, value: string) => {
    setGradesInput((prev) => ({
      ...prev,
      [studentId]: {
        ...prev[studentId],
        remarks: value,
      },
    }));
  };

  const handleSaveGrades = async () => {
    if (!selectedClass || !selectedSubject || locked) return;

    try {
      // An emptied mark that was saved before is sent empty, so it is taken away.
      const saved = new Set(termGrades.filter((g) => g.examType === examType).map((g) => g.studentId));
      const gradesArray = Object.entries(gradesInput)
        .filter(([studentId, val]) => val.score !== '' || saved.has(studentId))
        .map(([studentId, val]) => ({
          studentId,
          score: val.score === '' ? null : Number(String(val.score).replace(',', '.')),
          remarks: val.remarks,
        }));
      const outOfRange = gradesArray.find((g) => g.score !== null && (!Number.isFinite(g.score) || g.score < 0 || g.score > maxScore));
      if (outOfRange) {
        alert(t("Une note dépasse le barème : {0} est noté sur {1}.", [subject?.name || '', maxScore]));
        return;
      }

      if (gradesArray.length === 0) {
        alert(t("Enter at least one grade"));
        return;
      }

      const res = await gradesApi.recordBatch({
        ...where,
        subjectId: selectedSubject,
        term: selectedTerm,
        examType,
        grades: gradesArray,
      });

      alert(res.message);
      loadClassData();
    } catch (err: any) {
      alert(t("Erreur d'enregistrement: {0}", [err.response?.data?.message || err.message]));
    }
  };

  const handleGenerateClassBulletins = async () => {
    try {
      setLoading(true);
      const res = await gradesApi.generateClassReportCards({
        ...where,
        term: selectedTerm,
      });
      alert(res.message);
      loadClassData();
    } catch (err: any) {
      alert(t("Error: {0}", [err.message]));
    } finally {
      setLoading(false);
    }
  };

  // Whole class at once: every pupil's report card, in alphabetical order, one page each.
  const [bulkBusy, setBulkBusy] = useState<'' | 'print' | 'pdf'>('');
  const [bulkProgress, setBulkProgress] = useState('');
  const loadClassCards = async () => {
    const pupils = [...classReportCards].sort((a, b) => `${a.student?.lastName} ${a.student?.firstName}`.localeCompare(`${b.student?.lastName} ${b.student?.firstName}`, 'fr'));
    const cards: any[] = new Array(pupils.length);
    let done = 0, next = 0;
    // A few at a time: a class of 40 is ready in seconds without loading the server.
    const worker = async () => {
      while (next < pupils.length) {
        const index = next++;
        cards[index] = await gradesApi.getReportCardDetails({ studentId: pupils[index].studentId, ...where, term: selectedTerm });
        setBulkProgress(t('{0} / {1} bulletins', [++done, pupils.length]));
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, pupils.length) }, worker));
    return cards;
  };
  const handleBulk = async (action: 'print' | 'pdf') => {
    if (bulkBusy || !classReportCards.length) return;
    setBulkBusy(action); setBulkProgress('');
    try {
      if (action === 'print') await printReportCards(loadClassCards);
      else await downloadReportCardsPdf(await loadClassCards(), `Bulletins ${classDetails?.name || ''} ${selectedTerm}`);
    } catch (err: any) {
      alert(t('Téléchargement impossible : {0}', [err?.response?.data?.message || err?.message || '']));
    } finally { setBulkBusy(''); setBulkProgress(''); }
  };

  const handleViewBulletin = async (studentId: string) => {
    try {
      setLoading(true);
      const details = await gradesApi.getReportCardDetails({
        studentId,
        ...where,
        term: selectedTerm,
      });
      setSelectedReportCard(details);
      setShowReportCardModal(true);
    } catch (err: any) {
      alert(t("No report card has been calculated for this student yet. Generate report cards first."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Title & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800">{t("Cahier de Grades & Report Cards Scolaires")}</h2>
          <p className="text-xs text-slate-500">
            {t("Enter grades, calculate averages automatically, and generate report cards")}</p>
        </div>
        <div className="flex items-center space-x-2 bg-slate-200/80 p-1 rounded-xl text-xs font-semibold">
          <button
            onClick={() => setActiveTab('entry')}
            className={`px-3 py-1.5 rounded-lg transition ${
              activeTab === 'entry' ? 'bg-white text-emerald-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t("Enter Grades")}</button>
          {!onlySubject && <button
            onClick={() => setActiveTab('report_cards')}
            className={`px-3 py-1.5 rounded-lg transition ${
              activeTab === 'report_cards' ? 'bg-white text-emerald-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t("Bulletins Trimestriels (")}{classReportCards.length})
          </button>}
        </div>
      </div>

      {/* Selectors Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 text-xs">
        <div>
          {arClasses.length > 0 && (
            <div className="mb-2 inline-flex rounded-lg bg-slate-100 p-0.5 font-semibold">
              {(['FR', 'AR'] as const).map((value) => (
                <button key={value} type="button" onClick={() => switchTrack(value)} disabled={value === 'FR' && frClasses.length === 0}
                  className={`rounded-md px-3 py-1 disabled:opacity-40 ${track === value ? 'bg-white text-emerald-800 shadow-xs' : 'text-slate-600'}`}>
                  {value === 'FR' ? t('Français') : t('Arabe')}
                </button>
              ))}
            </div>
          )}
          <label className="font-semibold text-slate-600 block mb-1">{t("Class:")}</label>
          <select
            value={selectedClass}
            onChange={(e) => setSelectedClass(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-emerald-500"
          >
            {classes.length === 0 && <option value="">{t("Aucune classe")}</option>}
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="font-semibold text-slate-600 block mb-1">{t("Trimestre :")}</label>
          <select
            value={selectedTerm}
            onChange={(e) => setSelectedTerm(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-emerald-500"
          >
            <option value="TRIMESTRE_1">{t("1er Trimestre")}</option>
            <option value="TRIMESTRE_2">{t("Second term")}</option>
            <option value="TRIMESTRE_3">{t("Third term")}</option>
          </select>
        </div>

        {activeTab === 'entry' && (
          <>
            <div>
              <label className="font-semibold text-slate-600 block mb-1">{t("Subject :")}</label>
              <select
                value={selectedSubject}
                onChange={(e) => setSelectedSubject(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-emerald-500"
              >
                {classSubjects.length === 0 && <option value="">{t("Aucune matière pour ce niveau")}</option>}
                {classSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} — {t("sur {0}", [s.maxScore ?? 20])}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="font-semibold text-slate-600 block mb-1">{t("Assessment type:")}</label>
              <div className="flex gap-2">
                <select
                  value={examKind}
                  onChange={(e) => setExamKind(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-emerald-500"
                >
                  {Object.entries(kindLabels).map(([kind, label]) => <option key={kind} value={kind}>{t(label)}</option>)}
                </select>
                <select
                  value={examNumber}
                  onChange={(e) => setExamNumber(Number(e.target.value))}
                  aria-label={t("Numéro")}
                  className="w-20 bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-emerald-500"
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>N° {n}</option>)}
                </select>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Tab 1: Grade Entry */}
      {selectedClass && gradeLock && (locked || canLock) && (
        <div role="status" className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 text-xs ${locked ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-600'}`}>
          <span className="inline-flex items-center gap-2">
            {locked ? <Lock className="h-4 w-4" /> : <LockOpen className="h-4 w-4" />}
            {locked
              ? t('Notes verrouillées pour ce trimestre par {0} le {1} : elles ne peuvent plus être modifiées.', [gradeLock.lockedByName || '', gradeLock.lockedAt ? new Date(gradeLock.lockedAt).toLocaleDateString(locale()) : ''])
              : t('Notes ouvertes : les professeurs peuvent encore les saisir et les modifier.')}
          </span>
          {canLock && <button type="button" onClick={() => void toggleLock()} disabled={lockBusy}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold disabled:opacity-50 ${locked ? 'border border-amber-400 bg-white text-amber-900' : 'bg-amber-600 text-white'}`}>
            {locked ? <LockOpen className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            {t(locked ? 'Déverrouiller les notes' : 'Verrouiller les notes du trimestre')}
          </button>}
        </div>
      )}

      {activeTab === 'entry' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h3 className="font-bold text-sm text-slate-800">
                {t("Entering grades for:")}{classDetails?.name || t("Class")} • {subject?.name || t("Subject")}
              </h3>
              <p className="text-[11px] text-slate-500">
                {assessmentLabel(examType)} · {t("Barème : sur {0}", [maxScore])} · {examKind === 'COMPOSITION' ? t("Compte dans le bulletin") : t("Suivi seulement : ne compte pas dans le bulletin")}</p>
              {enteredAssessments.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <span className="text-[11px] text-slate-500">{t("Déjà saisi ce trimestre :")}</span>
                  {enteredAssessments.map(([type, count]) => (
                    <button key={type} type="button" onClick={() => { const [kind, n] = type.split('_'); setExamKind(kind); setExamNumber(Number(n) || 1); }}
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${type === examType ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                      {assessmentLabel(type)} ({count})
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              onClick={handleSaveGrades}
              disabled={locked}
              title={locked ? t('Notes verrouillées') : undefined}
              className="inline-flex items-center space-x-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-md transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{t("Save Grades")}</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100/60 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider">
                <tr>
                  <th className="px-5 py-3">{t("N°")}</th>
                  <th className="px-4 py-3">{t("Student ID & name")}</th>
                  <th className="px-4 py-3 w-40">{t("Note sur {0}", [maxScore])}</th>
                  <th className="px-4 py-3">{t("Teacher comments")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {classDetails?.enrollments?.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="text-center py-8 text-slate-400">
                      {t("No students enrolled in this class")}</td>
                  </tr>
                ) : (
                  classDetails?.enrollments?.map((enr: any, idx: number) => {
                    const student = enr.student;
                    const gradeVal = gradesInput[student.id]?.score ?? '';
                    const remarksVal = gradesInput[student.id]?.remarks ?? '';

                    return (
                      <tr key={student.id} className="hover:bg-slate-50/80 transition">
                        <td className="px-5 py-3 text-slate-400 font-mono">{idx + 1}</td>
                        <td className="px-4 py-3 font-semibold text-slate-800">
                          <div>
                            {student.firstName} {student.lastName}
                          </div>
                          <span className="text-[10px] text-slate-400 font-mono">{student.matricule}</span>
                          {student.frenchClass && <span className="ml-2 text-[10px] text-slate-500">{t("{0} (français)", [student.frenchClass])}</span>}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center space-x-1">
                            <input
                              type="number"
                              min="0"
                              max={maxScore}
                              step="0.25"
                              placeholder={`-- / ${maxScore}`}
                              value={gradeVal}
                              disabled={locked}
                              onChange={(e) => handleScoreChange(student.id, e.target.value)}
                              className="w-24 p-2 font-bold text-center border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500 bg-white"
                            />
                            <span className="text-slate-400 font-bold">/ {maxScore}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="text"
                            placeholder={t("Example: Careful work, good reasoning…")}
                            value={remarksVal}
                            disabled={locked}
                            onChange={(e) => handleRemarksChange(student.id, e.target.value)}
                            className="w-full p-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500 bg-white text-xs"
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab 2: Bulletins Trimestriels */}
      {onlySubject && <p className="rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">{t('Dans cette classe, vous notez seulement : {0}. Le professeur titulaire calcule et imprime les bulletins.', [onlySubject])}</p>}

      {activeTab === 'report_cards' && !onlySubject && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-bold text-sm text-slate-800">
                {t("Class report cards:")}{classDetails?.name} ({selectedTerm})
              </h3>
              <p className="text-[11px] text-slate-500">
                {t("Le bulletin se calcule sur les compositions : total des points / total des barèmes, moyenne sur 10.")}</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
            {bulkProgress && <span className="text-[11px] text-slate-500">{bulkProgress}</span>}
            <button
              onClick={() => void handleBulk('print')}
              disabled={!!bulkBusy || !classReportCards.length}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold shadow-md transition disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{bulkBusy === 'print' ? t('Préparation…') : t('Imprimer tous les bulletins')}</span>
            </button>
            <button
              onClick={() => void handleBulk('pdf')}
              disabled={!!bulkBusy || !classReportCards.length}
              className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold transition disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{bulkBusy === 'pdf' ? t('Préparation…') : t('Tous les bulletins en PDF')}</span>
            </button>
            <button
              onClick={handleGenerateClassBulletins}
              className="inline-flex items-center space-x-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t("Generate / Recalculate Report Cards")}</span>
            </button>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider">
                <tr>
                  <th className="px-5 py-3">{t("Rang")}</th>
                  <th className="px-4 py-3">{t("Student")}</th>
                  <th className="px-4 py-3">{t("Overall Average")}</th>
                  <th className="px-4 py-3">{t("Class Average")}</th>
                  <th className="px-4 py-3">{t("Official Comment")}</th>
                  <th className="px-5 py-3 text-right">{t("Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {classReportCards.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center py-8 text-slate-400">
                      {t("No report cards for this class and term. Select Generate / Recalculate.")}</td>
                  </tr>
                ) : (
                  classReportCards.map((rc) => (
                    <tr key={rc.id} className="hover:bg-slate-50/80 transition">
                      <td className="px-5 py-3">
                        <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full font-bold text-xs ${
                          rc.rank === 1 ? 'bg-amber-100 text-amber-800 ring-2 ring-amber-400' :
                          rc.rank === 2 ? 'bg-slate-200 text-slate-800' :
                          rc.rank === 3 ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'
                        }`}>
                          {rc.rank || '-'}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-800">
                        {rc.student?.firstName} {rc.student?.lastName}
                      </td>
                      <td className="px-4 py-3 font-bold text-sm text-emerald-700">
                        {rc.overallAverage} / 10
                      </td>
                      <td className="px-4 py-3 text-slate-500">
                        {rc.classAverage ? `${rc.classAverage} / 10` : '-'}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-700">
                        {rc.appreciation}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          onClick={() => handleViewBulletin(rc.studentId)}
                          className="inline-flex items-center space-x-1 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold transition"
                        >
                          <FileText className="w-3.5 h-3.5 text-emerald-400" />
                          <span>{t("View Report Card")}</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: Bulletin Scolaire Imprimable */}
      {showReportCardModal && selectedReportCard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto">
            {/* Header / Printable Document */}
            <div id="school-report-card" className="p-8 space-y-6" dir={isArabicCard ? 'rtl' : undefined}>
              {/* Republic & School Header */}
              {/* The letterhead stays left to right (phone numbers, address), even on an Arabic report card. */}
              <div dir="ltr"><SchoolHeader title={isArabicCard ? 'كشف النقاط' : t('BULLETIN DE NOTES')} year={selectedReportCard.academicYear?.name || '2026/2027'} /></div>

              {/* Student Details Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">{L(t("Student :"), 'التلميذ :')}</span>
                  <span className="font-bold text-slate-800">
                    {selectedReportCard.student?.firstName} {selectedReportCard.student?.lastName}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">{L(t("Matricule :"), 'رقم التسجيل :')}</span>
                  <span className="font-mono text-emerald-700 font-bold">{selectedReportCard.student?.matricule}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">{L(t("Class:"), 'القسم :')}</span>
                  <span className="font-bold text-slate-800">{selectedReportCard.arabicClass ? `${selectedReportCard.arabicClass.name} · ${selectedReportCard.classroom?.name}` : selectedReportCard.classroom?.name}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">{L(t("Class teacher:"), 'المعلم :')}</span>
                  <span className="font-medium text-slate-700">
                    {(() => { const teacher = selectedReportCard.arabicClass ? selectedReportCard.arabicClass.teacher : selectedReportCard.classroom?.teacher; return teacher?.firstName ? `${teacher.firstName} ${teacher.lastName}` : '—'; })()}
                  </span>
                </div>
              </div>

              {/* Grades Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                <table className="w-full text-start">
                  <thead className="bg-slate-100 border-b border-slate-200 text-slate-700 font-bold uppercase text-[11px]">
                    <tr>
                      <th className="px-4 py-2.5 text-start">{L(t("Subjects Taught"), 'المادة')}</th>
                      <th className="px-3 py-2.5 text-center">{L(t("Note"), 'الدرجة المحصلة')}</th>
                      <th className="px-3 py-2.5 text-center">{L(t("Barème"), 'الدرجة الكاملة')}</th>
                      <th className="px-4 py-2.5 text-start">{L(t("Appréciation"), 'التقدير')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedReportCard.subjectBreakdown?.map((sub: any, i: number) => (
                      <tr key={i} className="hover:bg-slate-50">
                        <td dir="auto" className="px-4 py-2.5 text-start font-semibold text-slate-800">{sub.subjectName}</td>
                        <td className="px-3 py-2.5 text-center font-bold text-emerald-700">{sub.score}</td>
                        <td dir="ltr" className="px-3 py-2.5 text-center font-mono">{sub.maxScore}{sub.coefficient !== 1 ? ` × ${sub.coefficient}` : ''}</td>
                        <td className="px-4 py-2.5 text-slate-600 italic text-[11px]">{sub.remarks || (isArabicCard ? arabicAppreciation(sub.appreciation) : sub.appreciation)}</td>
                      </tr>
                    ))}
                  </tbody>
                  {/* Footer Totals */}
                  <tfoot className="bg-slate-100 font-bold text-slate-800 border-t border-slate-200">
                    <tr>
                      <td className="px-4 py-2.5 uppercase">{L(t("OVERALL TOTAL"), 'المجموع العام')}</td>
                      <td className="px-3 py-2.5 text-center font-mono">{selectedReportCard.totalScore}</td>
                      <td className="px-3 py-2.5 text-center">{selectedReportCard.totalMaxScore}</td>
                      <td className="px-4 py-2.5 text-emerald-700 font-semibold">
                        <span className="text-sm text-emerald-800 font-black">{isArabicCard ? <>المعدل : <span dir="ltr">{selectedReportCard.overallAverage} / 10</span></> : t("Moyenne : {0} / 10", [selectedReportCard.overallAverage])}</span> · {isArabicCard ? arabicAppreciation(selectedReportCard.appreciation) : selectedReportCard.appreciation}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {selectedReportCard.otherAssessments?.length > 0 && (
                <div className="rounded-xl border border-slate-200 p-3 text-xs">
                  <p className="mb-2 font-semibold text-slate-700">{t("Exercices, devoirs et interrogations du trimestre (ne comptent pas dans la moyenne)")}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {selectedReportCard.otherAssessments.map((a: any, i: number) => (
                      <span key={i} className="rounded-lg bg-slate-50 px-2 py-1 text-slate-600">{a.subjectName} · {assessmentLabel(a.examType)} : <b>{a.score}/{a.maxScore}</b></span>
                    ))}
                  </div>
                </div>
              )}

              {/* Statistics & Ranking */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs text-center">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">{L(t("Student Rank"), 'الرتبة')}</span>
                  <span className="text-xl font-black text-emerald-700">
                    {selectedReportCard.rank ? (isArabicCard ? selectedReportCard.rank : `${selectedReportCard.rank}e`) : '-'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">{L(t("Class Average"), 'معدل القسم')}</span>
                  <span className="text-base font-bold text-slate-700">{selectedReportCard.classAverage || '-'}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">{L(t("Plus Forte Moyenne"), 'أعلى معدل')}</span>
                  <span className="text-base font-bold text-emerald-600">{selectedReportCard.maxAverage || '-'}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">{L(t("Plus Faible Moyenne"), 'أدنى معدل')}</span>
                  <span className="text-base font-bold text-rose-500">{selectedReportCard.minAverage || '-'}</span>
                </div>
              </div>

              {/* Remarks and Signatures */}
              <div className="pt-4 grid grid-cols-3 gap-4 text-xs border-t border-slate-200">
                <div className="text-center p-3 border border-slate-200 rounded-xl">
                  <p className="font-bold text-slate-700 mb-10">{L(t("Visa de l'Enseignant"), 'توقيع المعلم')}</p>
                  <p className="text-[10px] text-slate-300">{L(t("Signature"), 'التوقيع')}</p>
                </div>
                <div className="text-center p-3 border border-slate-200 rounded-xl">
                  <p className="font-bold text-slate-700 mb-10">{L(t("Principal’s Approval"), 'تأشيرة المدير')}</p>
                  <p className="text-[10px] text-slate-300">{L(t("Cachet & Signature"), 'الختم والتوقيع')}</p>
                </div>
                <div className="text-center p-3 border border-slate-200 rounded-xl">
                  <p className="font-bold text-slate-700 mb-10">{L(t("Parent’s Signature"), 'توقيع ولي الأمر')}</p>
                  <p className="text-[10px] text-slate-300">{L(t("Vu et pris connaissance"), 'اطلعت عليه')}</p>
                </div>
              </div>
            </div>

            {/* Modal Controls */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowReportCardModal(false)}
                className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs hover:bg-white"
              >
                {t("Close")}</button>
              <button
                type="button"
                onClick={() => printReportCard(selectedReportCard)}
                className="inline-flex items-center space-x-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-semibold shadow-md"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{t("Imprimer")}</span>
              </button>
              <button
                type="button"
                disabled={downloading}
                onClick={async () => { setDownloading(true); try { await downloadReportCardPdf(selectedReportCard); } catch (err: any) { alert(t('Téléchargement impossible : {0}', [err?.message || ''])); } finally { setDownloading(false); } }}
                className="inline-flex items-center space-x-1.5 px-4 py-2 border border-emerald-600 text-emerald-700 hover:bg-emerald-50 disabled:opacity-60 rounded-lg text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{downloading ? t('Préparation du PDF…') : t('Télécharger en PDF')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
