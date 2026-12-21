import {useFeeSettings} from '../fees/FeeProvider';
import { StudentPaymentStatus } from '../components/StudentPaymentStatus';
import { RegistrationFees } from '../components/RegistrationFees';
import { StudentBillingTools } from '../components/StudentBillingTools';
import { LateRegistrationsModal } from '../components/LateRegistrationsModal';
import { SchoolOptions } from '../components/SchoolOptions';
import { programFor, ageWarning, effectiveFees, money, supportsFullDay } from '../config/school';
import { printStudentInformation } from '../utils/schoolDocuments';
import { t, locale, roleLabel } from "../i18n/index";
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import QRCode from 'qrcode';
import {
  AlertTriangle, CalendarClock, CheckCircle2, Download, Eye, FilePlus2, FileText, Pencil, Phone,
  Search, ShieldCheck, Trash2, UserPlus, Users, X, Save, QrCode,
} from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import { classesApi, parentsApi, studentsApi } from '../services/api';
import { GuardiansEditor, guardiansFromStudent, guardiansPayload, type GuardianDraft } from '../components/GuardiansEditor';

const studentDocuments: { value: string; label: string; accept: string }[] = [
  { value: 'BIRTH_CERTIFICATE', label: 'Extrait de naissance', accept: '.pdf,.jpg,.jpeg,.png,.webp' },
  { value: 'STUDENT_PHOTO', label: t("Identity photo"), accept: '.jpg,.jpeg,.png,.webp' },
  { value: 'VACCINATION_BOOK', label: 'Carnet de vaccination', accept: '.pdf,.jpg,.jpeg,.png,.webp' },
  { value: 'MEDICAL_CERTIFICATE', label: t("Medical certificate"), accept: '.pdf,.jpg,.jpeg,.png,.webp' },
  { value: 'PREVIOUS_REPORT', label: t("Previous report card"), accept: '.pdf,.jpg,.jpeg,.png,.webp' },
];
const parentDocuments: { value: string; label: string; accept: string }[] = [
  { value: 'NATIONAL_ID_CARD', label: t("National identity card"), accept: '.pdf,.jpg,.jpeg,.png,.webp' },
  { value: 'PASSPORT', label: 'Passeport', accept: '.pdf,.jpg,.jpeg,.png,.webp' },
];

const formatError = (error: any) => {
  const message = error?.response?.data?.message || error?.message || 'Une erreur est survenue.';
  return Array.isArray(message) ? message.join(', ') : message;
};
const inputClass = 'mt-1 w-full min-w-0 rounded-lg border border-slate-200 bg-white p-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500';

export const StudentsPage: React.FC = () => {
  useFeeSettings();
  const { user } = useAuth();
  const roles = (user?.roles || []).map((role) => role.toUpperCase());
  const admin = roles.includes('ADMIN');
  const manager = roles.includes('ADMIN') || roles.includes('DIRECTEUR');
  const canRegister = manager || roles.includes('COMPTABLE');
  // The home's "Inscrire" button opens the enrolment form directly (?new=1).
  useEffect(() => { if (canRegister && new URLSearchParams(window.location.search).get('new') === '1') { setShowAddModal(true); window.history.replaceState(null, '', window.location.pathname); } }, [canRegister]);
  const canSeeFinances = manager || roles.includes('COMPTABLE') || (!roles.includes('ENSEIGNANT') && roles.includes('PARENT'));
  // Families' names and phone numbers are for the administration (admin, director, accountant) only.
  const familiesVisible = !roles.includes('ENSEIGNANT') || roles.some((role) => ['ADMIN', 'DIRECTEUR', 'COMPTABLE'].includes(role));
  const columns = 5 + (canSeeFinances ? 1 : 0) + (familiesVisible ? 1 : 0);
  const parentPortal = roles.includes('PARENT') && !roles.some((role) => ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT'].includes(role));

  const [deletion, setDeletion] = useState<any>(null);
  const [deleteMatricule, setDeleteMatricule] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [students, setStudents] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [parents, setParents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedClass, setSelectedClass] = useState(() => new URLSearchParams(window.location.search).get('classId') || '');
  const [fullDayFilter, setFullDayFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => { try { return Number(localStorage.getItem('students_page_size')) || 20; } catch { return 20; } });
  useEffect(() => { setPage(1); }, [search, selectedClass, fullDayFilter, pageSize]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedStudent, setSelectedStudent] = useState<any>(null);
  const [showLate, setShowLate] = useState(false);
  const attendanceSummary = selectedStudent?.attendanceSummary || { total: 0, present: 0, absent: 0, late: 0, excused: 0 };
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [detailsTab, setDetailsTab] = useState<'overview' | 'documents'>('overview');
  const [editingDetails, setEditingDetails] = useState(false);
  const [editData, setEditData] = useState<any>(null);
  const [savingDetails, setSavingDetails] = useState(false);
  const [uploadingCategory, setUploadingCategory] = useState('');
  const [documentError, setDocumentError] = useState('');
  const [studentPhoto, setStudentPhoto] = useState('');
  const [photoReloadKey, setPhotoReloadKey] = useState(0);
  const [studentQrCode, setStudentQrCode] = useState('');
  const [newGuardians, setNewGuardians] = useState<GuardianDraft[]>([]);
  const [formData, setFormData] = useState({
    firstName: '', lastName: '', gender: 'MALE', dateOfBirth: '2019-01-01',
    placeOfBirth: '', bloodGroup: '', address: '', classroomId: '',
    parentChoice: 'new', parentId: '', parentFirstName: '', parentLastName: '',
    parentPhone: '', parentEmail: '', parentAddress: '', parentProfession: '',
    parentRelation: 'Father', generateInvoice: true, presentSince: '',
    supplies: false, fullDay: false, transportZone: null as number|null, karate:false, eveningClasses:false, emergencyContactName:'', emergencyContactPhone:'', healthNotes:'', schoolItemsProvided:'',
  });

  const beginDeletion = async () => {
    if (!admin || !selectedStudent) return;
    setPreviewLoading(true); setDeleteError('');
    try {
      const preview = await studentsApi.deletionPreview(selectedStudent.id);
      setDeleteMatricule(''); setDeleteReason(''); setDeletion(preview);
    } catch (error) { setDeleteError(formatError(error)); }
    finally { setPreviewLoading(false); }
  };
  const confirmDeletion = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!admin || !deletion || deleting) return;
    setDeleting(true); setDeleteError('');
    try {
      await studentsApi.delete(deletion.id, { matricule: deleteMatricule, reason: deleteReason, confirmationToken: deletion.confirmationToken });
      setDeletion(null); setShowDetailsModal(false); setSelectedStudent(null);
      await loadData();
    } catch (error) { setDeleteError(formatError(error)); }
    finally { setDeleting(false); }
  };

  const loadData = async () => {
    try {
      setLoading(true);
      const [studentsRes, classesRes, parentsRes] = await Promise.all([
        studentsApi.getAll({ search, classId: selectedClass || undefined, fullDay: fullDayFilter || undefined }),
        parentPortal ? Promise.resolve([]) : classesApi.getAll(),
        canRegister ? parentsApi.getAll() : Promise.resolve([]),
      ]);
      setStudents(studentsRes);
      setClasses(classesRes);
      setParents(parentsRes);
      if (classesRes.length > 0 && !formData.classroomId) {
        setFormData((prev) => ({ ...prev, classroomId: classesRes[0].id }));
      }
    } catch (error) {
      console.error(t("Unable to load student records:"), error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void loadData(); }, [selectedClass, fullDayFilter]);

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    if (showDetailsModal && selectedStudent?.id) {
      studentsApi.getPhoto(selectedStudent.id)
        .then((blob) => {
          if (!active) return;
          objectUrl = URL.createObjectURL(blob);
          setStudentPhoto(objectUrl);
        })
        .catch(() => { if (active) setStudentPhoto(''); });
    } else setStudentPhoto('');
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [showDetailsModal, selectedStudent?.id, photoReloadKey]);

  useEffect(() => {
    let active = true;
    setStudentQrCode('');
    if (showDetailsModal && selectedStudent?.id) {
      QRCode.toDataURL('OSATT1:' + selectedStudent.id, {
        errorCorrectionLevel: 'M',
        margin: 2,
        width: 240,
      }).then((dataUrl) => { if (active) setStudentQrCode(dataUrl); });
    }
    return () => { active = false; };
  }, [showDetailsModal, selectedStudent?.id]);

  const handleSearchSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void loadData();
  };

  const handleOpenDetails = async (studentId: string, tab: 'overview' | 'documents' = 'overview') => {
    try {
      const details = await studentsApi.getOne(studentId);
      setSelectedStudent(details);
      setDetailsTab(tab);
      setEditingDetails(false);
      setDocumentError('');
      setShowDetailsModal(true);
    } catch (error) {
      alert(t("Unable to open the record: {0}", [formatError(error)]));
    }
  };

  const beginEdit = () => {
    if (!selectedStudent) return;
    const parent = selectedStudent.parent || {};
    setEditData({
      firstName: selectedStudent.firstName || '',
      lastName: selectedStudent.lastName || '',
      gender: selectedStudent.gender || 'MALE',
      dateOfBirth: selectedStudent.dateOfBirth ? new Date(selectedStudent.dateOfBirth).toISOString().slice(0, 10) : '',
      placeOfBirth: selectedStudent.placeOfBirth || '',
      ien: selectedStudent.ien || '', birthCertificate: selectedStudent.birthCertificate ?? true, repeating: selectedStudent.repeating ?? false,
      bloodGroup: selectedStudent.bloodGroup || '',
      address: selectedStudent.address || '',
      classroomId: selectedStudent.enrollments?.[0]?.classroomId || '',
      supplies: selectedStudent.supplies || false, fullDay: selectedStudent.fullDay || false, transportZone: selectedStudent.transportZone || null, karate: selectedStudent.karate || false, eveningClasses: selectedStudent.eveningClasses || false, emergencyContactName: selectedStudent.emergencyContactName || '', emergencyContactPhone: selectedStudent.emergencyContactPhone || '', healthNotes: selectedStudent.healthNotes || '', schoolItemsProvided: selectedStudent.schoolItemsProvided || '',
      guardians: guardiansFromStudent(selectedStudent),
      parentData: {
        firstName: parent.firstName || '', lastName: parent.lastName || '',
        phone: parent.phone || '', email: parent.email || '', address: parent.address || '',
        profession: parent.profession || '', relation: parent.relation || 'Guardian',
      },
    });
    setEditingDetails(true);
    setDetailsTab('overview');
  };

  const handleSaveDetails = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedStudent || !editData) return;
    setSavingDetails(true);
    try {
      const updated = await studentsApi.update(selectedStudent.id, { ...editData, guardians: guardiansPayload(editData.guardians || []) });
      setSelectedStudent(updated);
      setEditingDetails(false);
      await loadData();
    } catch (error) {
      alert(t("Unable to update the record: {0}", [formatError(error)]));
    } finally {
      setSavingDetails(false);
    }
  };



  const handleSubmitNewStudent = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      const payload: any = {
        firstName: formData.firstName.trim(), lastName: formData.lastName.trim(),
        gender: formData.gender, dateOfBirth: formData.dateOfBirth,
        placeOfBirth: formData.placeOfBirth, bloodGroup: formData.bloodGroup,
        address: formData.address, classroomId: formData.classroomId,
        generateInvoice: formData.generateInvoice, ...(manager && formData.presentSince ? { presentSince: formData.presentSince } : {}),
        supplies: formData.supplies, fullDay: formData.fullDay, transportZone: formData.transportZone, karate: formData.karate, eveningClasses: formData.eveningClasses, emergencyContactName: formData.emergencyContactName, emergencyContactPhone: formData.emergencyContactPhone, healthNotes: formData.healthNotes, schoolItemsProvided: formData.schoolItemsProvided,
      };
      if (formData.parentChoice === 'existing' && formData.parentId) {
        payload.parentId = formData.parentId;
      } else if (formData.parentFirstName.trim() && formData.parentPhone.trim()) {
        payload.parentData = {
          firstName: formData.parentFirstName.trim(),
          lastName: formData.parentLastName.trim() || formData.lastName.trim(),
          phone: formData.parentPhone.trim(), email: formData.parentEmail.trim() || undefined,
          profession: formData.parentProfession.trim() || undefined,
          relation: formData.parentRelation,
          address: formData.parentAddress.trim() || undefined,
        };
      }
      if (newGuardians.length) payload.guardians = guardiansPayload(newGuardians);
      let created;
      try {
        created = await studentsApi.create(payload);
      } catch (error: any) {
        const duplicates = error.response?.data?.duplicates;
        if (error.response?.status !== 409 || !Array.isArray(duplicates)) throw error;
        const list = duplicates.map((row: any) => `${row.firstName} ${row.lastName} — ${row.matricule}`).join('\n');
        const reason = window.prompt(`Un dossier similaire existe déjà :\n${list}\n\nVérifiez ce dossier. S'il s'agit bien d'un autre enfant, indiquez le motif de dérogation (10 caractères minimum). Annulez sinon.`);
        if (!reason) return;
        if (reason.trim().length < 10 || reason.trim().length > 1000) {
          alert('Le motif doit contenir entre 10 et 1 000 caractères.');
          return;
        }
        created = await studentsApi.create({ ...payload, duplicateOverrideReason: reason.trim() });
      }
      setShowAddModal(false);
      setNewGuardians([]);
      setFormData((previous) => ({ ...previous, firstName: '', lastName: '', parentFirstName: '', parentLastName: '', parentPhone: '', parentEmail: '', parentAddress: '', parentProfession: '', supplies: false, fullDay: false, transportZone: null, karate: false, eveningClasses: false, emergencyContactName: '', emergencyContactPhone: '', healthNotes: '', schoolItemsProvided: '', placeOfBirth: '', address: '', bloodGroup: '', presentSince: '' }));
      await loadData();
      await handleOpenDetails(created.id, manager ? 'documents' : 'overview');
    } catch (error: any) {
      const message = error.response?.status === 401
        ? t("Your session has expired. Sign in again to continue.")
        : formatError(error);
      alert(t("Erreur d’inscription : {0}", [message]));
    }
  };

  const uploadDocument = async (owner: 'student' | 'parent', ownerId: string, category: string, file?: File) => {
    if (!file || !selectedStudent) return;
    setUploadingCategory(`${owner}-${category}`);
    setDocumentError('');
    try {
      if (owner === 'student') {
        await studentsApi.uploadDocument(ownerId, category, file);
        if (category === 'STUDENT_PHOTO') setPhotoReloadKey((current) => current + 1);
      } else await parentsApi.uploadDocument(ownerId, category, file);
      await handleOpenDetails(selectedStudent.id, 'documents');
    } catch (error) {
      setDocumentError(formatError(error));
    } finally {
      setUploadingCategory('');
    }
  };

  const downloadDocument = async (owner: 'student' | 'parent', ownerId: string, document: any) => {
    try {
      const blob = owner === 'student'
        ? await studentsApi.downloadDocument(ownerId, document.id)
        : await parentsApi.downloadDocument(ownerId, document.id);
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = document.originalName;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setDocumentError(formatError(error));
    }
  };

  const deleteDocument = async (owner: 'student' | 'parent', ownerId: string, document: any) => {
    if (!window.confirm(t("Delete the document “{0} » ?", [document.originalName]))) return;
    try {
      if (owner === 'student') await studentsApi.deleteDocument(ownerId, document.id);
      else await parentsApi.deleteDocument(ownerId, document.id);
      await handleOpenDetails(selectedStudent.id, 'documents');
    } catch (error) {
      setDocumentError(formatError(error));
    }
  };

  const renderDocumentSection = (owner: 'student' | 'parent', ownerId: string, definitions: { value: string; label: string; accept: string }[], documents: any[] = []) => (
    <div className="space-y-3">
      {definitions.map((definition) => {
        const existing = documents.filter((document) => document.category === definition.value);
        const key = `${owner}-${definition.value}`;
        return (
          <div key={key} className="rounded-xl border border-slate-200 p-3 sm:p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="font-semibold text-sm text-slate-800">{definition.label}</p>
                {existing.length === 0 && <p className="mt-1 text-xs text-slate-400">{t("No files added")}</p>}
              </div>
              {manager && (
                <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">
                  <FilePlus2 className="h-4 w-4" />
                  {uploadingCategory === key ? t("Uploading…") : t("Add a file")}
                  <input type="file" accept={definition.accept} className="sr-only" disabled={uploadingCategory === key}
                    onChange={(event) => { void uploadDocument(owner, ownerId, definition.value, event.target.files?.[0]); event.target.value = ''; }} />
                </label>
              )}
            </div>
            {existing.map((document) => (
              <div key={document.id} className="mt-2 flex flex-col gap-2 rounded-lg bg-slate-50 p-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-2 text-xs text-slate-700">
                  <FileText className="h-4 w-4 shrink-0 text-emerald-700" />
                  <span className="truncate">{document.originalName}</span>
                  <span className="shrink-0 text-slate-400">{(document.size / 1024 / 1024).toFixed(1)} {t("Mo")}</span>
                </div>
                <div className="flex shrink-0 gap-2">
                  <button type="button" onClick={() => void downloadDocument(owner, ownerId, document)} className="rounded-md border border-slate-200 p-2 text-slate-600 hover:bg-white" title={t("Download")} aria-label={t("Download document")}><Download className="h-4 w-4" /></button>
                  {manager && <button type="button" onClick={() => void deleteDocument(owner, ownerId, document)} className="rounded-md border border-rose-200 p-2 text-rose-600 hover:bg-rose-50" title={t("Delete")} aria-label={t("Delete document")}><Trash2 className="h-4 w-4" /></button>}
                </div>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );

  const pageCount = Math.max(1, Math.ceil(students.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const firstIndex = (currentPage - 1) * pageSize;
  const pageStudents = students.slice(firstIndex, firstIndex + pageSize);

  return (
    <div className="min-w-0 space-y-5 sm:space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold text-slate-800">{t("Enrollment & Student Records")}</h2>
          <p className="text-xs text-slate-500">{t("Individual records and documents")}</p>
        </div>
        {manager && <button onClick={() => setShowLate(true)} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"><CalendarClock className="h-4 w-4" /><span>{t('Saisis en retard')}</span></button>}
        {canRegister && <button onClick={() => setShowAddModal(true)} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white shadow-md hover:bg-emerald-700"><UserPlus className="h-4 w-4" /><span>{t("New enrollment")}</span></button>}
      </div>

      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
        <form onSubmit={handleSearchSubmit} className="relative w-full sm:max-w-sm">
          <input type="search" placeholder={t("Search by name or student ID…")} value={search} onChange={(event) => setSearch(event.target.value)} className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500" />
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
        </form>
        <label className="text-xs text-slate-500">{t('Full-day option')}<select aria-label={t('Full-day option')} value={fullDayFilter} onChange={e=>setFullDayFilter(e.target.value)} className="ml-2 rounded-lg border border-slate-200 p-2"><option value="">{t('All')}</option><option value="true">{t('Yes')}</option><option value="false">{t('No')}</option></select></label>
        {classes.length > 0 && (
          <label className="flex w-full items-center gap-2 text-xs text-slate-500 sm:w-auto">
            <span className="shrink-0">{t("Class:")}</span>
            <select value={selectedClass} onChange={(event) => setSelectedClass(event.target.value)} className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 sm:flex-none">
              <option value="">{t("All classes")}</option>{classes.map((classroom) => <option key={classroom.id} value={classroom.id}>{classroom.name}</option>)}
            </select>
          </label>
        )}
      </div>

      <section aria-label={t('Élèves sur mobile')} className="space-y-3 md:hidden">
        {loading ? <p className="py-8 text-center text-slate-500">{t('Loading records…')}</p> : students.length === 0 ? <p className="py-8 text-center text-slate-500">{t('No students found.')}</p> : pageStudents.map((student, index) => {
          const classroom = student.enrollments?.[0]?.classroom;
          const balance = student.invoices?.reduce((sum: number, inv: any) => sum + inv.balance, 0) || 0;
          return <article key={student.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
            <div className="flex items-start gap-3"><div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-emerald-50 font-bold text-emerald-800">{student.firstName?.[0]}{student.lastName?.[0]}</div><div className="min-w-0 flex-1"><h3 className="break-words text-sm font-bold text-slate-900"><span className="mr-1.5 text-xs font-semibold text-slate-400">{firstIndex + index + 1}.</span>{student.firstName} {student.lastName}{student.departure && <span className="ml-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">{t("A quitté l’établissement")}</span>}</h3><p className="mt-1 break-all font-mono text-xs text-emerald-700">{student.matricule}</p><p className="mt-1 text-xs text-slate-500">{classroom?.name || t('Unassigned')} · {t(student.gender === 'MALE' ? 'Boy' : 'Girl')}</p></div></div>
            {(familiesVisible || student.parent) && <div className="mt-4 rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">{t('Parent / guardian')}</p><p className="mt-1 text-sm font-medium text-slate-800">{student.parent ? `${student.parent.firstName} ${student.parent.lastName}` : t('Not provided')}</p>{student.parent?.phone && <a href={`tel:${student.parent.phone.replace(/[^+0-9]/g, '')}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-emerald-700">{student.parent.phone}</a>}</div>}
            <div className="mt-3 flex items-center justify-between gap-2">{canSeeFinances ? <span className={`rounded-full px-2.5 py-1.5 text-xs font-medium ${balance > 0 ? 'bg-amber-50 text-amber-800' : 'bg-emerald-50 text-emerald-800'}`}>{balance > 0 ? `${t('Solde global :')} ${balance.toLocaleString()} ${t('F')}` : t('Paid up')}</span> : <span />}<button onClick={() => void handleOpenDetails(student.id)} className="flex min-h-11 items-center gap-2 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white"><Eye className="h-4 w-4" />{t('Dossier')}</button></div>{canSeeFinances&&<StudentPaymentStatus invoices={student.invoices}/>}
          </article>;
        })}
      </section>

      <div className="hidden md:block overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[800px] text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 font-semibold uppercase tracking-wider text-slate-600"><tr>
              <th className="w-12 py-3.5 pl-5 pr-1 text-right">{t("N°")}</th><th className="px-4 py-3.5">{t("Student ID & name")}</th><th className="px-4 py-3.5">{t("Class")}</th><th className="px-4 py-3.5">{t("Gender")}</th>{familiesVisible && <th className="px-4 py-3.5">{t("Parent / guardian")}</th>}{canSeeFinances && <th className="px-4 py-3.5">{t("Financial status")}</th>}<th className="px-5 py-3.5 text-right">{t("Actions")}</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? <tr><td colSpan={columns} className="p-8 text-center text-slate-400">{t("Loading records…")}</td></tr>
                : students.length === 0 ? <tr><td colSpan={columns} className="p-8 text-center text-slate-400">{t("No students found.")}</td></tr>
                  : pageStudents.map((student, index) => {
                    const classroom = student.enrollments?.[0]?.classroom;
                    const balance = student.invoices?.reduce((total: number, invoice: any) => total + invoice.balance, 0) || 0;
                    return <tr key={student.id} className="hover:bg-slate-50">
                      <td className="py-3.5 pl-5 pr-1 text-right font-mono text-slate-400">{firstIndex + index + 1}</td>
                      <td className="px-4 py-3.5"><div className="flex items-center gap-3"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-800">{student.firstName?.[0]}{student.lastName?.[0]}</div><div className="min-w-0"><p className="truncate text-sm font-semibold text-slate-800">{student.firstName} {student.lastName}{student.departure && <span className="ml-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800">{t("A quitté l’établissement")}</span>}</p><span className="inline-block rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] text-emerald-700">{student.matricule}</span></div></div></td>
                      <td className="px-4 py-3.5"><span className="rounded-md bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">{classroom?.name || t("Unassigned")}</span></td>
                      <td className="px-4 py-3.5 text-slate-600">{student.gender === 'MALE' ? t("Boy") : t("Girl")}</td>
                      {familiesVisible && <td className="px-4 py-3.5">{student.parent ? <><p className="font-medium text-slate-700">{student.parent.firstName} {student.parent.lastName}</p><p className="text-[11px] text-slate-400">{student.parent.phone}</p></> : <span className="italic text-slate-400">{t("Not provided")}</span>}</td>}
                      {canSeeFinances && <td className="px-4 py-3.5">{balance === 0 ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-medium text-emerald-800"><CheckCircle2 className="h-3 w-3" />{t("Paid up")}</span> : <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-medium text-amber-800"><AlertTriangle className="h-3 w-3" />{t("Solde global :")}{balance.toLocaleString()} {t("F")}</span>}<StudentPaymentStatus invoices={student.invoices}/></td>}
                      <td className="px-5 py-3.5 text-right"><button onClick={() => void handleOpenDetails(student.id)} className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200"><Eye className="h-3.5 w-3.5" /><span>{t("Dossier")}</span></button></td>
                    </tr>;
                  })}
            </tbody>
          </table>
        </div>
      </div>

      {!loading && students.length > 0 && <nav aria-label={t('Pagination')} className="flex flex-col items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs text-slate-600 sm:flex-row">
        <p>{t('Élèves {0} à {1} sur {2}', [String(firstIndex + 1), String(firstIndex + pageStudents.length), String(students.length)])}</p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1">{t('Par page')}<select value={pageSize} onChange={e => { const size = Number(e.target.value); setPageSize(size); try { localStorage.setItem('students_page_size', String(size)); } catch { /* optional */ } }} className="rounded-lg border border-slate-200 p-1.5">{[20, 50, 100].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
          <button type="button" disabled={currentPage <= 1} onClick={() => setPage(1)} className="min-h-9 rounded-lg border px-2.5 disabled:opacity-40" aria-label={t('Première page')}>«</button>
          <button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="min-h-9 rounded-lg border px-3 disabled:opacity-40">{t('Précédent')}</button>
          <span className="px-1 font-semibold text-slate-800">{t('Page {0} / {1}', [String(currentPage), String(pageCount)])}</span>
          <button type="button" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)} className="min-h-9 rounded-lg border px-3 disabled:opacity-40">{t('Suivant')}</button>
          <button type="button" disabled={currentPage >= pageCount} onClick={() => setPage(pageCount)} className="min-h-9 rounded-lg border px-2.5 disabled:opacity-40" aria-label={t('Dernière page')}>»</button>
        </div>
      </nav>}

      {showLate && manager && <LateRegistrationsModal canManage={manager} onClose={() => setShowLate(false)} onDone={() => void loadData()} />}
      {showAddModal && canRegister && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-2 backdrop-blur-sm sm:p-4">
          <div className="max-h-[94dvh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white p-4 sm:p-6"><div><h3 className="font-bold text-lg text-slate-800">{t("New enrollment")}</h3><p className="text-xs text-slate-500">{t("Documents can be added after enrollment.")}</p></div><button onClick={() => setShowAddModal(false)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100" aria-label={t("Close")}><X className="h-5 w-5" /></button></div>
            <form onSubmit={handleSubmitNewStudent} className="space-y-6 p-4 sm:p-6">
              <section><h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-emerald-700">{t("1. Student details")}</h4><div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium text-slate-700">{t("First name(s) *")}<input required value={formData.firstName} onChange={(e) => setFormData({ ...formData, firstName: e.target.value })} className={inputClass} /></label>
                <label className="text-xs font-medium text-slate-700">{t("Last name *")}<input required value={formData.lastName} onChange={(e) => setFormData({ ...formData, lastName: e.target.value })} className={inputClass} /></label>
                <label className="text-xs font-medium text-slate-700">{t("Gender")}<select value={formData.gender} onChange={(e) => setFormData({ ...formData, gender: e.target.value })} className={inputClass}><option value="MALE">{t("Boy")}</option><option value="FEMALE">{t("Girl")}</option></select></label>
                <label className="text-xs font-medium text-slate-700">{t("Date of birth")}<input type="date" value={formData.dateOfBirth} onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })} className={inputClass} /></label>
                <label className="text-xs font-medium text-slate-700">{t("Place of birth")}<input value={formData.placeOfBirth} onChange={(e) => setFormData({ ...formData, placeOfBirth: e.target.value })} className={inputClass} /></label>
                <label className="text-xs font-medium text-slate-700">{t("Blood type")}<select value={formData.bloodGroup} onChange={(e) => setFormData({ ...formData, bloodGroup: e.target.value })} className={inputClass}><option value="">{t("Not provided")}</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((group) => <option key={group}>{group}</option>)}</select></label>
                <label className="text-xs font-medium text-slate-700 sm:col-span-2">{t("Student address")}<input value={formData.address} onChange={(e) => setFormData({ ...formData, address: e.target.value })} className={inputClass} /></label>
                <label className="text-xs font-medium text-slate-700 sm:col-span-2">{t("Assigned class *")}<select required value={formData.classroomId} onChange={(e) => setFormData({ ...formData, classroomId: e.target.value, karate: ['TPS','PS'].includes(classes.find(c=>c.id===e.target.value)?.level) ? false : formData.karate, supplies: ['CI','CP','CE1','CE2','CM1','CM2'].includes(classes.find(c=>c.id===e.target.value)?.level) ? formData.supplies : false, fullDay: supportsFullDay(classes.find(c=>c.id===e.target.value)) ? formData.fullDay : false })} disabled={!classes.length} className={inputClass}><option value="">{classes.length ? t("Choose a class…") : t("No classes created")}</option>{classes.map((classroom) => <option key={classroom.id} value={classroom.id}>{classroom.name} {t("— initial amount")}{effectiveFees({},classroom).registrationFee.toLocaleString()} {t("F")}</option>)}</select>{!classes.length && <span className="mt-1 block text-amber-700">{t("Create a class in")}<Link className="underline" to="/classes">{t("Classes & Subjects")}</Link>.</span>}</label>
              </div></section>

              <section className="border-t border-slate-100 pt-5"><h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-emerald-700">{t("2. Parent / legal guardian")}</h4><div className="mb-4 flex flex-wrap gap-4 text-xs">
                {ageWarning(formData.dateOfBirth, classes.find(c=>c.id===formData.classroomId)) && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t('Below the recommended minimum age; enrolment is permitted.')}</p>}<RegistrationFees value={formData} classroomId={formData.classroomId}/><SchoolOptions level={classes.find(c=>c.id===formData.classroomId)?.level} allowFullDay={supportsFullDay(classes.find(c=>c.id===formData.classroomId))} value={formData} program={programFor(classes.find(c=>c.id===formData.classroomId))} onChange={v=>setFormData(prev=>({...prev,...v, emergencyContactName:v.emergencyContactName || '',emergencyContactPhone:v.emergencyContactPhone || '',healthNotes:v.healthNotes || '',schoolItemsProvided:v.schoolItemsProvided || ''}))}/>
              <label className="flex items-center gap-2"><input type="radio" name="parentChoice" checked={formData.parentChoice === 'new'} onChange={() => setFormData({ ...formData, parentChoice: 'new' })} />{t("Nouveau parent")}</label>
                <label className="flex items-center gap-2"><input type="radio" name="parentChoice" checked={formData.parentChoice === 'existing'} onChange={() => setFormData({ ...formData, parentChoice: 'existing' })} />{t("Existing parent")}</label>
              </div>
              {formData.parentChoice === 'existing' ? <label className="text-xs font-medium text-slate-700">{t("Choose a parent")}<select value={formData.parentId} onChange={(e) => setFormData({ ...formData, parentId: e.target.value })} className={inputClass}><option value="">{t("Select…")}</option>{parents.map((parent) => <option key={parent.id} value={parent.id}>{parent.firstName} {parent.lastName} — {parent.phone}</option>)}</select></label> : <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium text-slate-700">{t("Parent’s first name *")}<input required value={formData.parentFirstName} onChange={(e) => setFormData({ ...formData, parentFirstName: e.target.value })} className={inputClass} /></label>
                <label className="text-xs font-medium text-slate-700">{t("Parent’s last name")}<input value={formData.parentLastName} onChange={(e) => setFormData({ ...formData, parentLastName: e.target.value })} className={inputClass} /></label>
                <label className="text-xs font-medium text-slate-700">{t("Phone *")}<input required value={formData.parentPhone} onChange={(e) => setFormData({ ...formData, parentPhone: e.target.value })} className={inputClass} /></label>
                <label className="text-xs font-medium text-slate-700">{t("Parent’s email")}<input type="email" value={formData.parentEmail} onChange={(e) => setFormData({ ...formData, parentEmail: e.target.value })} className={inputClass} /></label>
                <label className="text-xs font-medium text-slate-700">{t("Relationship")}<select value={formData.parentRelation} onChange={(e) => setFormData({ ...formData, parentRelation: e.target.value })} className={inputClass}><option value="Father">{t("Father")}</option><option value="Mother">{t("Mother")}</option><option value="Guardian">{t("Guardian")}</option></select></label>
                <label className="text-xs font-medium text-slate-700">{t("Profession")}<input value={formData.parentProfession} onChange={(e) => setFormData({ ...formData, parentProfession: e.target.value })} className={inputClass} /></label>
                <label className="text-xs font-medium text-slate-700 sm:col-span-2">{t("Parent’s address")}<input value={formData.parentAddress} onChange={(e) => setFormData({ ...formData, parentAddress: e.target.value })} className={inputClass} /></label>
              </div>}</section>
              <GuardiansEditor value={newGuardians} onChange={setNewGuardians} inputClass={inputClass} />

              {manager && <label className="block border-t border-slate-100 pt-4 text-xs font-medium text-slate-700">{t('Présent à l’école depuis (élève saisi en retard)')}<input type="date" value={formData.presentSince} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setFormData({ ...formData, presentSince: e.target.value })} className={inputClass} /><span className="mt-1 block font-normal text-slate-500">{t('À remplir seulement si l’élève vient déjà depuis un mois passé : ses mensualités depuis cette date sont créées tout de suite.')}</span></label>}
              <label className="flex items-start gap-2 border-t border-slate-100 pt-4 text-xs text-slate-700"><input type="checkbox" checked={formData.generateInvoice} onChange={(e) => setFormData({ ...formData, generateInvoice: e.target.checked })} className="mt-0.5 rounded text-emerald-600" />{t("Automatically create the enrollment fee invoice")}</label>
              <div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end"><button type="button" onClick={() => setShowAddModal(false)} className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm text-slate-600">{t("Cancel")}</button><button type="submit" disabled={!classes.length} className="rounded-lg bg-emerald-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50">{t("Confirm enrollment")}</button></div>
            </form>
          </div>
        </div>
      )}

      {admin && deletion && <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/70 p-3">
        <form onSubmit={confirmDeletion} role="dialog" aria-modal="true" aria-labelledby="delete-student-title" className="max-h-[95dvh] w-full max-w-xl space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl">
          <h2 id="delete-student-title" className="text-lg font-bold text-red-800">Supprimer définitivement ce dossier ?</h2>
          <p className="text-sm"><b>{deletion.name}</b><br/><span className="font-mono">{deletion.matricule}</span></p>
          <p className="rounded-lg bg-red-50 p-3 text-sm text-red-900">Cette action retire le dossier et ses informations scolaires, documents, factures, paiements et remboursements. Les montants correspondants disparaîtront des statistiques. Aucun remboursement réel ne sera effectué. Pour un départ réel, utilisez « Départ / remboursement ».</p>
          <div className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-sm">
            <span>Factures : <b>{deletion.counts.invoices}</b></span><span>Paiements : <b>{deletion.counts.payments}</b></span>
            <span>Remboursements : <b>{deletion.counts.refunds}</b></span><span>Documents : <b>{deletion.counts.documents}</b></span>
            <span>Inscriptions : <b>{deletion.counts.enrollments}</b></span><span>Présences : <b>{deletion.counts.attendances}</b></span>
            <span>Notes : <b>{deletion.counts.grades}</b></span><span>Bulletins : <b>{deletion.counts.reportCards}</b></span>
            <span className="col-span-2">Facturé : <b>{money(deletion.invoiced)}</b> · Encaissé brut : <b>{money(deletion.received)}</b> · Remboursé : <b>{money(deletion.refunded)}</b></span>
          </div>
          <p className="text-xs text-slate-600">Le dossier parent et les autres élèves sont conservés. Une trace de suppression avec votre identité, le motif et une copie des données du dossier est conservée pour contrôle. Il n’existe pas de bouton d’annulation après suppression.</p>
          <label className="block text-sm font-medium">Motif de suppression<textarea required minLength={10} maxLength={1000} disabled={deleting} value={deleteReason} onChange={e=>setDeleteReason(e.target.value)} placeholder="Exemple : doublon du dossier OS-2026-…" className={inputClass}/></label>
          <label className="block text-sm font-medium">Recopiez le matricule {deletion.matricule}<input required autoComplete="off" disabled={deleting} value={deleteMatricule} onChange={e=>setDeleteMatricule(e.target.value)} className={inputClass}/></label>
          {deleteError && <p role="alert" className="text-sm text-red-700">{deleteError}</p>}
          <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={deleting} onClick={()=>{setDeletion(null);setDeleteError('');}} className="rounded-lg border px-4 py-2 text-sm">Annuler</button><button type="submit" disabled={deleting || deleteMatricule !== deletion.matricule || deleteReason.trim().length < 10} className="rounded-lg bg-red-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">{deleting ? 'Suppression…' : 'Supprimer définitivement'}</button></div>
        </form>
      </div>}

      {showDetailsModal && selectedStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-2 backdrop-blur-sm sm:p-4">
          <div className="max-h-[95dvh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white shadow-2xl">
            <div className="sticky top-0 z-20 flex flex-col gap-3 border-b border-slate-100 bg-white p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
              <div className="flex min-w-0 items-center gap-3"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-600 font-bold text-white">{selectedStudent.firstName?.[0]}{selectedStudent.lastName?.[0]}</div><div className="min-w-0"><h3 className="truncate font-bold text-slate-800">{selectedStudent.firstName} {selectedStudent.lastName}</h3><p className="font-mono text-xs text-emerald-700">{t("Matricule :")}{selectedStudent.matricule}</p></div></div>
              <div className="flex items-center justify-end gap-2">{manager && <><button disabled={Boolean(selectedStudent.departure)} onClick={beginEdit} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Pencil className="h-3.5 w-3.5" />{t("Edit")}</button><Link to={`/refunds?studentId=${selectedStudent.id}`} className="inline-flex items-center gap-1 rounded-lg border border-amber-200 px-3 py-2 text-xs font-semibold text-amber-800">{t("Départ / remboursement")}</Link></>}{admin && <button disabled={previewLoading} onClick={beginDeletion} className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 disabled:opacity-50"><Trash2 className="h-3.5 w-3.5" />{previewLoading ? 'Chargement…' : 'Supprimer'}</button>}<button onClick={() => setShowDetailsModal(false)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100" aria-label={t("Close record")}><X className="h-5 w-5" /></button></div>
            </div>
            {deleteError && !deletion && <p role="alert" className="m-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">{deleteError}</p>}
            <div className="border-b border-slate-100 px-4 sm:px-6"><div className="flex gap-5"><button onClick={() => { setDetailsTab('overview'); setEditingDetails(false); }} className={`border-b-2 py-3 text-xs font-semibold ${detailsTab === 'overview' ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500'}`}>{t("Informations")}</button>{manager && <button onClick={() => { setDetailsTab('documents'); setEditingDetails(false); }} className={`border-b-2 py-3 text-xs font-semibold ${detailsTab === 'documents' ? 'border-emerald-600 text-emerald-700' : 'border-transparent text-slate-500'}`}>{t("Documents")}</button>}</div></div>

            {detailsTab === 'overview' && <div className="space-y-5 p-4 sm:p-6">{ageWarning(editingDetails ? editData?.dateOfBirth : selectedStudent.dateOfBirth,editingDetails ? classes.find(c=>c.id===editData?.classroomId) || selectedStudent.enrollments?.[0]?.classroom : selectedStudent.enrollments?.[0]?.classroom) && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{t('Below the recommended minimum age; enrolment is permitted.')}</p>}
              {editingDetails && editData ? <form onSubmit={handleSaveDetails} className="space-y-5">
                <section><h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-emerald-700">{t("Student information")}</h4><div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="text-xs font-medium text-slate-700">{t("First name(s)")}<input required value={editData.firstName} onChange={(e) => setEditData({ ...editData, firstName: e.target.value })} className={inputClass} /></label><label className="text-xs font-medium text-slate-700">{t("Last name")}<input required value={editData.lastName} onChange={(e) => setEditData({ ...editData, lastName: e.target.value })} className={inputClass} /></label>
                  <label className="text-xs font-medium text-slate-700">{t("Gender")}<select value={editData.gender} onChange={(e) => setEditData({ ...editData, gender: e.target.value })} className={inputClass}><option value="MALE">{t("Boy")}</option><option value="FEMALE">{t("Girl")}</option></select></label><label className="text-xs font-medium text-slate-700">{t("Date of birth")}<input type="date" value={editData.dateOfBirth} onChange={(e) => setEditData({ ...editData, dateOfBirth: e.target.value })} className={inputClass} /></label>
                  <label className="text-xs font-medium text-slate-700">{t("Place of birth")}<input value={editData.placeOfBirth} onChange={(e) => setEditData({ ...editData, placeOfBirth: e.target.value })} className={inputClass} /></label><label className="text-xs font-medium text-slate-700">{t("Blood type")}<select value={editData.bloodGroup} onChange={(e) => setEditData({ ...editData, bloodGroup: e.target.value })} className={inputClass}><option value="">{t("Not provided")}</option>{['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((group) => <option key={group}>{group}</option>)}</select></label>
                  <fieldset className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:col-span-2 sm:grid-cols-3"><legend className="px-1 text-xs font-semibold text-slate-500">PLANETE 3</legend><label className="text-xs font-medium text-slate-700">{t('IEN (attribué par PLANETE)')}<input value={editData.ien} onChange={(e) => setEditData({ ...editData, ien: e.target.value.toUpperCase() })} placeholder={t('Pas encore')} className={inputClass} /></label><label className="flex items-center gap-2 text-xs font-medium text-slate-700"><input type="checkbox" checked={editData.birthCertificate} onChange={(e) => setEditData({ ...editData, birthCertificate: e.target.checked })} />{t('Extrait de naissance fourni')}</label><label className="flex items-center gap-2 text-xs font-medium text-slate-700"><input type="checkbox" checked={editData.repeating} onChange={(e) => setEditData({ ...editData, repeating: e.target.checked })} />{t('Redoublant cette année')}</label></fieldset>
                  <label className="text-xs font-medium text-slate-700 sm:col-span-2">{t("Adresse")}<input value={editData.address} onChange={(e) => setEditData({ ...editData, address: e.target.value })} className={inputClass} /></label><label className="text-xs font-medium text-slate-700 sm:col-span-2">{t("Current class")}<select value={editData.classroomId} onChange={(e) => setEditData({ ...editData, classroomId: e.target.value, karate: ['TPS','PS'].includes(classes.find(c=>c.id===e.target.value)?.level) ? false : editData.karate, supplies: ['CI','CP','CE1','CE2','CM1','CM2'].includes(classes.find(c=>c.id===e.target.value)?.level) ? editData.supplies : false, fullDay: supportsFullDay(classes.find(c=>c.id===e.target.value)) ? editData.fullDay : false })} className={inputClass}><option value="">{t("Keep unchanged")}</option>{classes.map((classroom) => <option key={classroom.id} value={classroom.id}>{classroom.name}</option>)}</select></label>
                </div></section>
                <section className="border-t border-slate-100 pt-4"><h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-emerald-700">{t("Parent / guardian")}</h4><div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {(['firstName', 'lastName', 'phone', 'email', 'relation', 'profession', 'address'] as const).map((field) => <label key={field} className="text-xs font-medium capitalize text-slate-700">{{firstName:t("First name"),lastName:t("Last name"),phone:t("Phone"),email:'E-mail',relation:t('Relationship'),profession:t("Profession"),address:t("Adresse")}[field]}<input type={field === 'email' ? 'email' : 'text'} value={field === 'relation' ? t(editData.parentData[field]) : editData.parentData[field]} onChange={(e) => setEditData({ ...editData, parentData: { ...editData.parentData, [field]: e.target.value } })} required={['firstName', 'lastName', 'phone'].includes(field)} className={inputClass} /></label>)}
                </div></section>
                <GuardiansEditor value={editData.guardians || []} onChange={rows => setEditData({ ...editData, guardians: rows })} inputClass={inputClass} />
                <RegistrationFees studentId={selectedStudent.id} value={editData} classroomId={editData.classroomId || selectedStudent.enrollments?.[0]?.classroomId}/><SchoolOptions level={(classes.find(c=>c.id===editData.classroomId) || selectedStudent.enrollments?.[0]?.classroom)?.level} allowFullDay={supportsFullDay(classes.find(c=>c.id===editData.classroomId) || selectedStudent.enrollments?.[0]?.classroom)} value={editData} program={programFor(classes.find(c=>c.id===editData.classroomId) || selectedStudent.enrollments?.[0]?.classroom)} onChange={v=>setEditData((prev:any)=>({...prev,...v}))}/><div className="flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:justify-end"><button type="button" onClick={() => setEditingDetails(false)} className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm text-slate-600">{t("Cancel")}</button><button type="submit" disabled={savingDetails} className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"><Save className="h-4 w-4" />{savingDetails ? t("Saving…") : t("Save changes")}</button></div>
              </form> : <>
                <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-4 text-xs sm:grid-cols-4"><div><span className="block text-slate-400">{t("Born")}</span><b className="text-slate-800">{new Date(selectedStudent.dateOfBirth).toLocaleDateString(locale())}</b></div><div><span className="block text-slate-400">{t("Place")}</span><b className="text-slate-800">{selectedStudent.placeOfBirth || t("Not provided")}</b></div><div><span className="block text-slate-400">{t("Class")}</span><b className="text-emerald-700">{selectedStudent.enrollments?.[0]?.classroom?.name || t("Unassigned")}</b></div><div><span className="block text-slate-400">{t("Blood type")}</span><b className="text-slate-800">{selectedStudent.bloodGroup || t("Not provided")}</b></div></div>
                {manager && <div className="rounded-xl border border-slate-200 p-3 text-xs text-slate-600"><p>{t("Created by:")}<strong>{selectedStudent.createdByName || t("History unavailable")}</strong>{selectedStudent.createdByRole ? ` · ${roleLabel(selectedStudent.createdByRole)}` : ''}</p><p className="mt-1">{t("Class assigned by:")}<strong>{selectedStudent.enrollments?.[0]?.registeredByName || t("History unavailable")}</strong></p>{selectedStudent.updatedByName && <p className="mt-1">{t("Last updated by:")}<strong>{selectedStudent.updatedByName}</strong></p>}</div>}
                {selectedStudent.parent && <div className="rounded-xl border border-slate-200 p-4"><h4 className="mb-2 text-xs font-bold uppercase text-slate-500">{t("Parent / legal guardian")}</h4><div className="flex flex-col gap-2 text-xs sm:flex-row sm:items-center sm:justify-between"><div><p className="font-semibold text-slate-800">{selectedStudent.parent.firstName} {selectedStudent.parent.lastName} · {t(selectedStudent.parent.relation || 'Parent')}</p><p className="text-slate-500">{selectedStudent.parent.profession || t("Occupation not provided")}</p><p className="text-slate-500">{selectedStudent.parent.email || ''}</p></div><span className="inline-flex items-center gap-1 text-slate-600"><Phone className="h-3.5 w-3.5 text-emerald-600" />{selectedStudent.parent.phone}</span></div></div>}
                {selectedStudent.guardians?.length > 0 && <div className="rounded-xl border border-slate-200 p-4"><h4 className="mb-2 text-xs font-bold uppercase text-slate-500">{t('Autres responsables')}</h4><ul className="space-y-2 text-xs">{selectedStudent.guardians.map((row: any) => <li key={row.id} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between"><div><p className="font-semibold text-slate-800">{row.parent?.firstName} {row.parent?.lastName} · {row.relation}</p>{row.parent?.email && <p className="text-slate-500">{row.parent.email}</p>}</div>{row.parent?.phone && <span className="inline-flex items-center gap-1 text-slate-600"><Phone className="h-3.5 w-3.5 text-emerald-600" />{row.parent.phone}</span>}</li>)}</ul></div>}
              </>}
              <button type="button" onClick={()=>printStudentInformation(selectedStudent)} className="rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white">{t('Print student information sheet')}</button>
              {!editingDetails && <SchoolOptions level={selectedStudent.enrollments?.[0]?.classroom?.level} allowFullDay={supportsFullDay(selectedStudent.enrollments?.[0]?.classroom)} value={selectedStudent} disabled program={programFor(selectedStudent.enrollments?.[0]?.classroom)} onChange={()=>{}}/>}
              <section className="grid gap-4 rounded-xl border border-slate-200 p-4 sm:grid-cols-[minmax(0,1fr)_190px]">
                <div className="flex min-w-0 items-center gap-4">
                  {studentPhoto ? <img src={studentPhoto} alt={"Photo de " + selectedStudent.firstName + ' ' + selectedStudent.lastName} className="h-28 w-24 shrink-0 rounded-xl border border-slate-200 object-cover" /> : <div className="grid h-28 w-24 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-400"><Users className="h-9 w-9" /></div>}
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-slate-800">{t("Student card")}</h4>
                    <p className="mt-1 text-xs text-slate-500">{selectedStudent.firstName} {selectedStudent.lastName}</p>
                    <p className="font-mono text-xs text-emerald-700">{selectedStudent.matricule}</p>
                    <p className="mt-2 text-[11px] text-slate-500">{selectedStudent.enrollments?.[0]?.classroom?.name || t("No class assigned")}</p>
                    {!studentPhoto && manager && <button type="button" onClick={() => setDetailsTab('documents')} className="mt-2 text-xs font-semibold text-emerald-700 hover:underline">{t("Add an identity photo")}</button>}
                  </div>
                </div>
                <div className="flex flex-col items-center justify-center rounded-lg bg-slate-50 p-3 text-center">
                  {studentQrCode ? <img src={studentQrCode} alt={"QR code de " + selectedStudent.matricule} className="h-32 w-32 mix-blend-multiply" /> : <div className="grid h-32 w-32 place-items-center text-slate-300"><QrCode className="h-14 w-14" /></div>}
                  <p className="mt-1 text-[10px] font-semibold text-slate-600">{t("Attendance QR code")}</p>
                  {studentQrCode && <a href={studentQrCode} download={"QR-" + selectedStudent.matricule + '.png'} className="mt-1 text-[11px] font-semibold text-emerald-700 hover:underline">{t("Download QR code")}</a>}
                </div>
              </section>

              <section>
                <h4 className="mb-2 text-xs font-bold uppercase text-slate-500">{t("Attendance summary —")}{attendanceSummary.total} {t("days")}</h4>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-lg bg-emerald-50 p-3 text-center"><span className="block text-[10px] font-bold uppercase text-emerald-700">{t("Present")}</span><b className="text-lg text-emerald-800">{attendanceSummary.present}</b></div>
                  <div className="rounded-lg bg-rose-50 p-3 text-center"><span className="block text-[10px] font-bold uppercase text-rose-700">{t("Absences")}</span><b className="text-lg text-rose-800">{attendanceSummary.absent}</b></div>
                  <div className="rounded-lg bg-amber-50 p-3 text-center"><span className="block text-[10px] font-bold uppercase text-amber-700">{t("Lates")}</span><b className="text-lg text-amber-800">{attendanceSummary.late}</b></div>
                  <div className="rounded-lg bg-sky-50 p-3 text-center"><span className="block text-[10px] font-bold uppercase text-sky-700">{t("Excused")}</span><b className="text-lg text-sky-800">{attendanceSummary.excused}</b></div>
                </div>
              </section>

              <section>
                <h4 className="mb-2 text-xs font-bold uppercase text-slate-500">{t("Notes & bulletins")}</h4>
                {selectedStudent.reportCards?.length > 0 && <div className="mb-2 flex flex-wrap gap-2">{selectedStudent.reportCards.map((card: any) => <span key={card.id} className="rounded-lg bg-indigo-50 px-3 py-2 text-xs text-indigo-800">{card.term.replace('_', ' ')} {t("· moyenne")}<b>{Number(card.overallAverage).toFixed(2)}/20</b>{card.rank ? ' · rang ' + card.rank : ''}</span>)}</div>}
                {!selectedStudent.grades?.length ? <p className="text-xs text-slate-400">{t("No grades recorded")}</p> : <div className="max-h-56 space-y-2 overflow-auto">{selectedStudent.grades.map((grade: any) => <div key={grade.id} className="flex flex-col gap-1 rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs sm:flex-row sm:items-center sm:justify-between"><div><p className="font-semibold text-slate-800">{grade.subject?.name || t("Subject")}</p><p className="text-[11px] text-slate-500">{grade.term.replace('_', ' ')} · {grade.examType} · {new Date(grade.date).toLocaleDateString(locale())}</p></div><b className="text-emerald-700">{Number(grade.score).toFixed(2)} / {Number(grade.maxScore).toFixed(2)}</b></div>)}</div>}
              </section>

              <section>
                <h4 className="mb-2 text-xs font-bold uppercase text-slate-500">{t("Attendance history")}</h4>
                {!selectedStudent.attendances?.length ? <p className="text-xs text-slate-400">{t("No attendance recorded")}</p> : <div className="max-h-56 space-y-2 overflow-auto">{selectedStudent.attendances.map((attendance: any) => <div key={attendance.id} className="flex flex-col gap-1 rounded-lg border border-slate-100 p-3 text-xs sm:flex-row sm:items-center sm:justify-between"><div><b className="text-slate-800">{new Date(attendance.date).toLocaleDateString(locale())}</b><span className="ml-2 text-slate-500">{attendance.classroom?.name || ''}</span>{attendance.reason && <p className="text-[11px] text-slate-500">{attendance.reason}{attendance.justified ? t(" · excused") : ''}</p>}</div><span className="font-semibold text-slate-700">{attendance.status === 'PRESENT' ? t("Present") : attendance.status === 'ABSENT' ? 'Absent' : attendance.status === 'LATE' ? t("Late") : t("Excused")}{attendance.checkInAt ? t(" · arrived at ") + new Date(attendance.checkInAt).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }) : ''}</span></div>)}</div>}
              </section>

              {canSeeFinances && <section><h4 className="mb-2 text-xs font-bold uppercase text-slate-500">{t("Financial history & invoices")}</h4>{(manager || roles.includes('COMPTABLE')) && !selectedStudent.departure && <StudentBillingTools key={selectedStudent.id} student={selectedStudent} classes={classes} canManage={manager} onChanged={() => void handleOpenDetails(selectedStudent.id, detailsTab as any)} />}<div className="space-y-2">{!selectedStudent.invoices?.length ? <p className="text-xs text-slate-400">{t("No invoices recorded")}</p> : selectedStudent.invoices.map((invoice: any) => <div key={invoice.id} className="flex flex-col gap-2 rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs sm:flex-row sm:items-center sm:justify-between"><div><p className="font-semibold text-slate-800">{invoice.title}</p><p className="text-[11px] text-slate-400">{invoice.invoiceNumber} {t("· Due:")}{new Date(invoice.dueDate).toLocaleDateString(locale())}</p></div><div className="sm:text-right"><p className="font-bold text-slate-800">{invoice.amount.toLocaleString()} {t("FCFA")}</p><span className="inline-block rounded bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-800">{invoice.cancelledAt ? 'Annulée' : invoice.status === 'PAID' ? t("Paid") : invoice.status === 'PARTIAL' ? t("Balance: {0} F", [invoice.balance.toLocaleString()]) : t("Unpaid")}</span></div></div>)}</div></section>}
            </div>}

            {detailsTab === 'documents' && manager && <div className="space-y-6 p-4 sm:p-6">
              <div><h4 className="mb-3 text-sm font-bold text-slate-800">{t("Student documents")}</h4>{renderDocumentSection('student', selectedStudent.id, studentDocuments, selectedStudent.documents || [])}</div>
              {selectedStudent.parent && <div className="border-t border-slate-100 pt-5"><h4 className="mb-3 text-sm font-bold text-slate-800">{t("Parent documents —")}{selectedStudent.parent.firstName} {selectedStudent.parent.lastName}</h4>{renderDocumentSection('parent', selectedStudent.parent.id, parentDocuments, selectedStudent.parent.documents || [])}</div>}
              {documentError && <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{documentError}</div>}
              <p className="text-xs text-slate-400">{t("Formats: PDF, JPG, PNG, WEBP · 10 MB maximum per file. Files are stored in the application’s private storage.")}</p>
            </div>}
          </div>
        </div>
      )}
    </div>
  );
};
