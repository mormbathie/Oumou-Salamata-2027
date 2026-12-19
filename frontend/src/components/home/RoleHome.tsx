import React, { useCallback, useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { BookOpenCheck, ClipboardCheck, DoorOpen, Users, ListChecks, BookMarked, MessageCircle, ScanQrCode, UserCheck, Baby, BedDouble, Moon, BookOpen, Inbox, Info, HandCoins, Eye, EyeOff, Maximize2, X, History } from 'lucide-react';
import { t, locale, statusLabel } from '../../i18n/index';
import { useAuth } from '../../auth/AuthContext';
import { useFeatures } from '../../auth/FeaturesContext';
import { apeApi, arabicClassesApi, classesApi, staffAttendanceApi, studentsApi } from '../../services/api';
import { HomeBand, HomeCard, HomeList, RoundShortcuts, type HomeRow, type Shortcut } from './HomeKit';
import { useLiveReload } from '../../live/LiveContext';
import { TransactionDetail, methodLabel } from './TransactionDetail';
import { readHidden, saveHidden } from './HistoryKit';
import { PrayerBand, useIslamicToday } from '../islamic/IslamicWidgets';

const time = (value?: string) => value ? new Date(value).toLocaleTimeString(locale(), { timeZone: 'Africa/Dakar', hour: '2-digit', minute: '2-digit' }) : '—';
const day = (value: string) => new Date(value).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Dakar' });

/** Where each role landed before it had a home: still used on a computer. */
const desktopDestination = (hasRole: (roles: string[]) => boolean) =>
  hasRole(['CONTROLEUR_PRESENCE']) ? '/attendance/scan' : hasRole(['PARENT']) ? '/parent-portal' : hasRole(['ENSEIGNANT']) ? '/students' : hasRole(['OUSTAZ']) ? '/quran-memorization' : hasRole(['SURVEILLANT_INTERNAT']) ? '/boarding' : hasRole(['ASSOCIATION_PARENTS']) ? '/ape' : '/profile';

const usePhone = () => {
  const query = '(max-width: 767px)';
  const [phone, setPhone] = useState(() => window.matchMedia(query).matches);
  useEffect(() => { const list = window.matchMedia(query); const change = () => setPhone(list.matches); list.addEventListener('change', change); return () => list.removeEventListener('change', change); }, []);
  return phone;
};

/** Phone home of every role but the office: each one gets its own card and its own shortcuts. */
export const RoleHome: React.FC = () => {
  const { hasRole } = useAuth();
  const phone = usePhone();
  if (!phone) return <Navigate to={desktopDestination(hasRole)} replace />;
  const home = hasRole(['ENSEIGNANT']) ? <TeacherHome /> : hasRole(['PARENT']) ? <ParentHome /> : hasRole(['CONTROLEUR_PRESENCE']) ? <ControllerHome /> : hasRole(['OUSTAZ']) ? <OustazHome /> : hasRole(['SURVEILLANT_INTERNAT']) ? <BoardingHome /> : hasRole(['ASSOCIATION_PARENTS']) ? <ApeHome /> : null;
  if (!home) return <Navigate to="/profile" replace />;
  return <div className="-m-4">{home}</div>;
};

const COMMON: Shortcut[] = [
  { to: '/messages', label: 'Messages', icon: MessageCircle, tone: 'bg-sky-100 text-sky-700', feature: 'messages' },
  { to: '/quran', label: 'Coran', icon: BookOpen, tone: 'bg-emerald-100 text-emerald-700', feature: 'quranReader' },
  { to: '/islamic-life', label: 'Prières', icon: Moon, tone: 'bg-indigo-100 text-indigo-700', feature: 'islamicLife' },
];

/* ---------- Teacher: their own QR card in the middle, like a payment card. ---------- */

const TeacherHome: React.FC = () => {
  const { user } = useAuth();
  const { isEnabled } = useFeatures();
  const badges = isEnabled('staffAttendance');
  const [qr, setQr] = useState(''), [big, setBig] = useState(false), [history, setHistory] = useState<any>(null), [classes, setClasses] = useState<any[]>([]), [arabic, setArabic] = useState<any[]>([]);
  useEffect(() => {
    if (badges) {
      staffAttendanceApi.myCard().then((card: any) => QRCode.toDataURL(card.code, { width: 480, margin: 1 })).then(setQr).catch(() => setQr(''));
      staffAttendanceApi.myHistory().then(setHistory).catch(() => {});
    }
    classesApi.getAll().then(setClasses).catch(() => {});
    arabicClassesApi.list().then(setArabic).catch(() => {});
  }, [badges]);
  const todayRecord = history?.records?.find((record: any) => record.date?.slice(0, 10) === today());
  const status = !badges ? '' : !todayRecord?.checkInAt ? t('Pas encore pointé aujourd’hui') : todayRecord.checkOutAt ? `${t('Arrivée')} ${time(todayRecord.checkInAt)} · ${t('Départ')} ${time(todayRecord.checkOutAt)}` : `${t('Arrivé à')} ${time(todayRecord.checkInAt)}${todayRecord.minutesLate ? ` · ${todayRecord.minutesLate} min ${t('de retard')}` : ''}`;
  const pupils = classes.reduce((sum, item) => sum + (item._count?.enrollments || 0), 0) + arabic.reduce((sum, item) => sum + (item._count?.students || item.students?.length || 0), 0);
  const rows: HomeRow[] = [
    ...classes.map(item => ({ key: item.id, title: item.name, subtitle: item.groups?.length ? `${t('Classe de français')} · ${t('Groupe')} ${item.groups.map((group: any) => group.name).join(', ')}` : t('Classe de français'), right: `${item._count?.enrollments || 0} ${t('élèves')}`, to: `/students?classId=${item.id}` })),
    ...arabic.map(item => ({ key: item.id, title: item.name, subtitle: item.groups?.length ? `${t('Classe d’arabe')} · ${t('Groupe')} ${item.groups.map((group: any) => group.name).join(', ')}` : t('Classe d’arabe'), right: `${item._count?.students ?? item.students?.length ?? 0} ${t('élèves')}`, to: '/class-lists' })),
  ];
  const shortcuts: Shortcut[] = [
    { to: '/teacher-badge', label: 'Badger', icon: DoorOpen, tone: 'bg-emerald-100 text-emerald-700', feature: 'staffAttendance' },
    { to: '/attendance', label: 'Appel', icon: ClipboardCheck, tone: 'bg-cyan-100 text-cyan-700', feature: 'attendance' },
    { to: '/grades', label: 'Notes', icon: BookOpenCheck, tone: 'bg-violet-100 text-violet-700', feature: 'grades' },
    { to: '/students', label: 'Élèves', icon: Users, tone: 'bg-amber-100 text-amber-700' },
    { to: '/class-lists', label: 'Listes', icon: ListChecks, tone: 'bg-teal-100 text-teal-700', feature: 'classLists' },
    { to: '/quran-memorization', label: 'Hifz', icon: BookMarked, tone: 'bg-lime-100 text-lime-700', feature: 'quranMemorization' },
    ...COMMON,
  ];
  return <>
    <HomeBand tall={badges} chip={`${classes.length + arabic.length} ${t(classes.length + arabic.length > 1 ? 'classes' : 'classe')}`} label={badges ? t('Ma carte de pointage') : t('Mes élèves')} title={badges ? `${user?.firstName || ''} ${user?.lastName || ''}`.trim() || user?.username : pupils} line={badges ? status : t('dans mes classes')} />
    {badges ? <HomeCard className="-mt-20 p-5">
      <button type="button" onClick={() => qr && setBig(true)} className="relative mx-auto block rounded-2xl border-4 border-emerald-600 bg-white p-2" aria-label={t('Agrandir mon QR code')}>
        {qr ? <img src={qr} alt={t('Mon QR code de pointage')} className="h-48 w-48" /> : <span className="flex h-48 w-48 items-center justify-center text-sm text-slate-400">{t('Chargement…')}</span>}
        <span className="absolute -bottom-3 -right-3 flex h-9 w-9 items-center justify-center rounded-full bg-emerald-600 text-white shadow"><Maximize2 className="h-4 w-4" /></span>
      </button>
      <p className="mt-4 text-center text-sm font-semibold text-slate-800">{t('Montrez ce code au contrôleur pour pointer')}</p>
      <p className="text-center text-xs text-slate-500">{t('Ou badgez vous-même au QR code de la porte.')}</p>
    </HomeCard> : <HomeCard className="grid grid-cols-2 divide-x divide-slate-100 py-4 text-center"><div><p className="text-xl font-black text-slate-900">{classes.length + arabic.length}</p><p className="text-xs text-slate-500">{t('Classes')}</p></div><div><p className="text-xl font-black text-slate-900">{pupils}</p><p className="text-xs text-slate-500">{t('Élèves')}</p></div></HomeCard>}
    <RoundShortcuts items={shortcuts} />
    <HomeList title="Mes classes" last={!(badges && history?.records?.length > 0)} rows={rows} empty="Aucune classe ne vous est encore attribuée." />
    {badges && history?.records?.length > 0 && <HomeList title="Mes pointages" more="/teacher-badge" empty="" rows={history.records.slice(0, 5).map((record: any) => ({ key: record.id, title: day(record.date), subtitle: `${t('Arrivée')} ${time(record.checkInAt)} · ${t('Départ')} ${time(record.checkOutAt)}`, right: <span className={record.status === 'PRESENT' ? 'text-emerald-700' : record.status === 'LATE' ? 'text-amber-600' : 'text-rose-600'}>{statusLabel(record.status)}</span> }))} />}
    {big && <div role="dialog" aria-modal="true" data-back-layer="teacher-qr" className="fixed inset-0 z-[60] flex flex-col items-center justify-center bg-white p-6" onClick={() => setBig(false)}>
      <button type="button" aria-label={t('Fermer')} className="absolute right-4 top-4 rounded-full bg-slate-100 p-3"><X className="h-5 w-5" /></button>
      <img src={qr} alt={t('Mon QR code de pointage')} className="w-full max-w-xs" />
      <p className="mt-6 text-lg font-bold text-slate-900">{user?.firstName} {user?.lastName}</p>
      <p className="text-sm text-slate-500">{t('Montrez ce code au contrôleur pour pointer')}</p>
    </div>}
  </>;
};

/* ---------- Parent: what is left to pay in big, then each child. ---------- */

const HIDE_KEY = 'school_hide_amounts';
const ParentHome: React.FC = () => {
  const [children, setChildren] = useState<any[]>([]), [files, setFiles] = useState<Record<string, any>>({}), [hidden, setHidden] = useState(() => localStorage.getItem(HIDE_KEY) === '1');
  useEffect(() => {
    studentsApi.getAll().then(async (list: any[]) => {
      setChildren(list);
      const details = await Promise.all(list.slice(0, 8).map(child => studentsApi.getOne(child.id).catch(() => null)));
      setFiles(Object.fromEntries(details.filter(Boolean).map((file: any) => [file.id, file])));
    }).catch(() => {});
  }, []);
  const due = (file: any) => (file?.invoices || []).filter((invoice: any) => !invoice.cancelledAt).reduce((sum: number, invoice: any) => sum + Math.max(0, invoice.balance || 0), 0);
  const total = Object.values(files).reduce((sum, file) => sum + due(file), 0);
  const money = (value: number) => hidden ? '•••••' : `${Math.round(value).toLocaleString(locale())} F`;
  const toggle = () => { localStorage.setItem(HIDE_KEY, hidden ? '0' : '1'); setHidden(!hidden); };
  const shortcuts: Shortcut[] = [
    { to: '/parent-portal', label: 'Mes enfants', icon: Baby, tone: 'bg-emerald-100 text-emerald-700' },
    { to: '/requests', label: 'Demandes', icon: Inbox, tone: 'bg-amber-100 text-amber-700', feature: 'requests' },
    { to: '/school-information', label: 'Infos école', icon: Info, tone: 'bg-teal-100 text-teal-700' },
    ...COMMON,
  ];
  return <>
    <HomeBand chip={`${children.length} ${t(children.length > 1 ? 'enfants' : 'enfant')}`} label={t('Reste à payer')} title={<button type="button" onClick={toggle} className="inline-flex items-center gap-3">{money(total)}{hidden ? <Eye className="h-6 w-6 opacity-80" /> : <EyeOff className="h-6 w-6 opacity-80" />}</button>} line={t('pour tous vos enfants')} />
    <HomeCard className="grid grid-cols-2 divide-x divide-slate-100 py-4 text-center">
      <Link to="/parent-portal"><p className="text-xl font-black text-slate-900">{children.length}</p><p className="text-xs text-slate-500">{t('Enfants inscrits')}</p></Link>
      <Link to="/parent-portal"><p className="text-xl font-black text-slate-900">{Object.values(files).filter(file => due(file) > 0).length}</p><p className="text-xs text-slate-500">{t('Avec un reste à payer')}</p></Link>
    </HomeCard>
    <RoundShortcuts items={shortcuts} />
    <HomeList title="Mes enfants" more="/parent-portal" empty="Aucun enfant rattaché à votre compte. Contactez le secrétariat." rows={children.map(child => ({ key: child.id, title: `${child.firstName} ${child.lastName}`, subtitle: [child.enrollments?.[0]?.classroom?.name, child.matricule].filter(Boolean).join(' · '), right: files[child.id] ? (due(files[child.id]) > 0 ? <span className="text-rose-600">{money(due(files[child.id]))}</span> : t('À jour')) : '', to: `/parent-portal?child=${child.id}` }))} />
  </>;
};

/* ---------- Attendance controller: one big button to scan. ---------- */

const ControllerHome: React.FC = () => {
  const { isEnabled } = useFeatures();
  const [staff, setStaff] = useState<any[]>([]);
  useEffect(() => { if (isEnabled('staffAttendance')) staffAttendanceApi.list(today()).then((rows: any) => setStaff(rows?.teachers || [])).catch(() => {}); }, [isEnabled]);
  const arrived = staff.filter(row => row.attendance?.checkInAt).length;
  const shortcuts: Shortcut[] = [
    { to: '/attendance/scan', label: 'Scanner', icon: ScanQrCode, tone: 'bg-emerald-100 text-emerald-700', feature: 'attendance' },
    { to: '/attendance', label: 'Présences', icon: ClipboardCheck, tone: 'bg-cyan-100 text-cyan-700', feature: 'attendance' },
    { to: '/staff-attendance', label: 'Pointage profs', icon: UserCheck, tone: 'bg-violet-100 text-violet-700', feature: 'staffAttendance' },
    { to: '/preschool', label: 'Préscolaire', icon: Baby, tone: 'bg-amber-100 text-amber-700', feature: 'preschool' },
    ...COMMON,
  ];
  return <>
    <HomeBand label={t('Présences du jour')} title={new Date().toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' })} line={staff.length ? `${arrived} / ${staff.length} ${t('enseignants arrivés')}` : undefined} />
    <HomeCard className="p-4">
      <Link to="/attendance/scan" className="flex items-center gap-4 rounded-2xl bg-emerald-600 p-4 text-white active:scale-[0.98] transition">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white/20"><ScanQrCode className="h-8 w-8" /></span>
        <span><span className="block text-lg font-bold">{t('Scanner une carte')}</span><span className="block text-xs text-emerald-100">{t('Élèves et enseignants')}</span></span>
      </Link>
    </HomeCard>
    <RoundShortcuts items={shortcuts} />
    {staff.length > 0 && <HomeList title="Enseignants aujourd’hui" more="/staff-attendance" empty="" rows={staff.slice(0, 8).map((row: any) => { const record = row.attendance || {}; return { key: row.id, title: `${row.firstName || ''} ${row.lastName || ''}`.trim() || row.username, subtitle: `${t('Arrivée')} ${time(record.checkInAt)} · ${t('Départ')} ${time(record.checkOutAt)}`, right: record.checkInAt ? <span className="text-emerald-700">✓</span> : <span className="text-slate-400">—</span> }; })} />}
    {!staff.length && <div className="pb-24" />}
  </>;
};

/* ---------- Oustaz, boarding supervisor and parents’ association. ---------- */

const SimpleHome: React.FC<{ label: string; title: string; line?: string; main: { to: string; label: string; detail: string; icon: React.ElementType }; shortcuts: Shortcut[] }> = ({ label, title, line, main, shortcuts }) => {
  const Icon = main.icon;
  const { isEnabled } = useFeatures();
  const { data: islamic } = useIslamicToday(isEnabled('islamicLife'));
  return <>
    <HomeBand label={t(label)} title={t(title)} line={line && t(line)} />
    <HomeCard className="p-4"><Link to={main.to} className="flex items-center gap-4 rounded-2xl bg-emerald-600 p-4 text-white active:scale-[0.98] transition"><span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-white/20"><Icon className="h-8 w-8" /></span><span><span className="block text-lg font-bold">{t(main.label)}</span><span className="block text-xs text-emerald-100">{t(main.detail)}</span></span></Link></HomeCard>
    <RoundShortcuts items={shortcuts} />
    <div className="mt-2 bg-white px-4 pb-24 pt-4">{islamic && isEnabled('islamicLife') && <PrayerBand data={islamic} compact />}</div>
  </>;
};

const OustazHome = () => <SimpleHome label="Espace oustaz" title="Mémorisation du Coran" main={{ to: '/quran-memorization', label: 'Suivi du Hifz', detail: 'Noter les sourates récitées', icon: BookMarked }} shortcuts={[
  { to: '/quran-memorization', label: 'Hifz', icon: BookMarked, tone: 'bg-emerald-100 text-emerald-700', feature: 'quranMemorization' },
  { to: '/quran-circles', label: 'Halkhas', icon: Users, tone: 'bg-amber-100 text-amber-700', feature: 'quranCircles' },
  ...COMMON,
]} />;

const BoardingHome = () => <SimpleHome label="Espace internat" title="Internat" main={{ to: '/boarding', label: 'Suivi de l’internat', detail: 'Présences, repas et nuits', icon: BedDouble }} shortcuts={[
  { to: '/boarding', label: 'Internat', icon: BedDouble, tone: 'bg-emerald-100 text-emerald-700', feature: 'boarding' },
  ...COMMON,
]} />;

/** Parents' association: the cash balance in big, then the latest operations; a tap opens the detail. */
const ApeHome: React.FC = () => {
  const [data, setData] = useState<any>(null), [hidden, setHidden] = useState(readHidden), [open, setOpen] = useState<any>(null);
  const load = useCallback(() => apeApi.summary().then(setData).catch(() => {}), []);
  useEffect(() => { void load(); }, [load]);
  useLiveReload(load, ['ape']);
  const money = (value: number) => hidden ? '•••••' : `${value < 0 ? '−' : ''}${Math.abs(Math.round(value || 0)).toLocaleString(locale())} F`;
  const toggle = () => setHidden(value => { saveHidden(!value); return !value; });
  const totals = data?.totals || {};
  const shortcuts: Shortcut[] = [
    { to: '/ape', label: 'Caisse', icon: HandCoins, tone: 'bg-emerald-100 text-emerald-700', feature: 'ape' },
    { to: '/ape/history', label: 'Historique', icon: History, tone: 'bg-amber-100 text-amber-700', feature: 'ape' },
    ...COMMON,
  ];
  return <>
    <HomeBand chip={data?.year?.name} label={t('Solde de la caisse')} title={<button type="button" onClick={toggle} className="inline-flex items-center gap-3">{money(totals.balance)}{hidden ? <Eye className="h-6 w-6 opacity-80" /> : <EyeOff className="h-6 w-6 opacity-80" />}</button>} line={t('{0} opération(s) cette année', [totals.count ?? 0])} />
    <HomeCard className="grid grid-cols-2 divide-x divide-slate-100 py-4 text-center">
      <div><p className="text-xl font-black text-emerald-700">{money(totals.income)}</p><p className="text-xs text-slate-500">{t('Entrées')}</p></div>
      <div><p className="text-xl font-black text-rose-600">{money(totals.expenses)}</p><p className="text-xs text-slate-500">{t('Dépenses')}</p></div>
    </HomeCard>
    <RoundShortcuts items={shortcuts} />
    <HomeList title="Dernières opérations" more="/ape/history" empty="Aucune opération enregistrée." rows={(data?.entries || []).slice(0, 6).map((entry: any) => { const out = entry.direction === 'OUT'; return {
      key: entry.id, onClick: () => setOpen(entry),
      title: <span className={entry.cancelledAt ? 'text-slate-400 line-through' : out ? 'text-rose-700' : ''}>{entry.label}</span>,
      subtitle: `${new Date(entry.date).toLocaleDateString(locale(), { timeZone: 'Africa/Dakar', day: 'numeric', month: 'long' })} · ${methodLabel(entry.paymentMethod)}`,
      right: <span className={entry.cancelledAt ? 'text-slate-400 line-through' : out ? 'text-rose-600' : 'text-emerald-700'}>{hidden ? '•••' : `${out ? '−' : '+'}${Math.round(entry.amount).toLocaleString(locale())} F`}</span>,
    }; })} />
    {open && <TransactionDetail transaction={{ kind: 'ape', entry: open }} onClose={() => setOpen(null)} />}
  </>;
};
