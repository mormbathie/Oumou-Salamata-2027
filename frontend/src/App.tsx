import {FeeProvider} from './fees/FeeProvider';
import {FeeSettingsPage} from './pages/FeeSettingsPage';
import { SuppliesPage } from './pages/SuppliesPage';
import { RefundsPage } from './pages/RefundsPage';
import { DiscountsPage } from './pages/DiscountsPage';
import { RegistrationReportPage } from './pages/RegistrationReportPage';
import { TeacherBadgePage } from './pages/TeacherBadgePage';
import { ParentPortalPage } from './pages/ParentPortalPage';
import { AcademicTransitionPage } from './pages/AcademicTransitionPage';
import { FinanceControlPage } from './pages/FinanceControlPage';
import { ActivityPaymentsPage } from './pages/ActivityPaymentsPage';
import { SchoolInformationPage } from './pages/SchoolInformationPage';
import { ReceiptVerificationPage } from './pages/ReceiptVerificationPage';
import { CashbookPage } from './pages/CashbookPage';
import { t } from "./i18n/index";
import React, { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { FeaturesProvider, useFeatures } from './auth/FeaturesContext';
import { AppLock } from './auth/AppLock';
import { Layout } from './components/Layout';
import { DashboardPage } from './pages/DashboardPage';
import { RoleHome } from './components/home/RoleHome';
import { PaymentsHistoryPage } from './pages/PaymentsHistoryPage';
import { ApeHistoryPage } from './pages/ApeHistoryPage';
import { StudentsPage } from './pages/StudentsPage';
import { ParentsPage } from './pages/ParentsPage';
import { FinancesPage } from './pages/FinancesPage';
import { GradesPage } from './pages/GradesPage';
import { AttendancePage } from './pages/AttendancePage';
import { ClassesPage } from './pages/ClassesPage';
import { ClassListsPage } from './pages/ClassListsPage';
import { RequestsPage } from './pages/RequestsPage';
import { MessagesPage } from './pages/MessagesPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { LoginPage } from './pages/LoginPage';
import { UsersPage } from './pages/UsersPage';
import { PasswordPage } from './pages/PasswordPage';
import { ProfilePage } from './pages/ProfilePage';
import { StaffAttendancePage } from './pages/StaffAttendancePage';
import { DataTransferPage } from './pages/DataTransferPage';
import { PlanetePage } from './pages/PlanetePage';
import { TimetablePage } from './pages/TimetablePage';
import { DayReportPage } from './pages/DayReportPage';
import { BackupsPage } from './pages/BackupsPage';
import { PreschoolPage } from './pages/PreschoolPage';
import { IslamicLifePage } from './pages/IslamicLifePage';
import { QuranCirclesPage } from './pages/QuranCirclesPage';
import { QuranMemorizationPage } from './pages/QuranMemorizationPage';
import { BoardingPage } from './pages/BoardingPage';
import { ApePage } from './pages/ApePage';
import { MonthlyReportPage } from './pages/MonthlyReportPage';
import { SalariesPage } from './pages/SalariesPage';
const QuranPage = lazy(() => import('./pages/QuranPage').then(module => ({ default: module.QuranPage })));
import { FeaturesPage } from './pages/FeaturesPage';

const AttendanceScanPage = lazy(() => import('./pages/AttendanceScanPage').then((module) => ({ default: module.AttendanceScanPage })));

const RequireAuth: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authenticated, initializing, user } = useAuth();
  const location = useLocation();
  if (initializing) return <div className="grid min-h-screen place-items-center text-slate-500">{t("Checking your session…")}</div>;
  if (authenticated && user?.mustChangePassword && location.pathname !== '/password') return <Navigate to="/password" replace />;
  // Phone number, unlock code and lock screen come right after the temporary password.
  if (authenticated && !user?.mustChangePassword) return <AppLock>{children}</AppLock>;
  return authenticated ? <>{children}</> : <Navigate to="/login" replace state={location.pathname === '/teacher-badge' ? { returnTo: location.pathname + location.hash } : undefined} />;
};

const RequireRoles: React.FC<{ roles: string[]; children: React.ReactNode }> = ({ roles, children }) => {
  const { hasRole } = useAuth();
  if (hasRole(roles)) return <>{children}</>;
  return <Navigate to={hasRole(['PARENT']) ? '/parent-portal' : hasRole(['ENSEIGNANT']) ? '/students' : hasRole(['OUSTAZ']) ? '/quran-memorization' : hasRole(['SURVEILLANT_INTERNAT']) ? '/boarding' : hasRole(['ASSOCIATION_PARENTS']) ? '/ape' : '/'} replace />;
};

// A module switched off by the administrator: a plain message, never a redirect loop.
const RequireFeature: React.FC<{ feature: string; children: React.ReactNode }> = ({ feature, children }) => {
  const { isEnabled } = useFeatures();
  if (isEnabled(feature)) return <>{children}</>;
  return <p className="mx-auto mt-10 max-w-lg rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-600">{t('Cette fonctionnalité est désactivée par l’administrateur.')}</p>;
};

/** The office gets the dashboard; every other role its own phone home. */
const HomeRoute: React.FC = () => {
  const { hasRole } = useAuth();
  return hasRole(['ADMIN', 'DIRECTEUR', 'COMPTABLE']) ? <DashboardPage /> : <RoleHome />;
};

const HomeByRole: React.FC = () => {
  const { hasRole } = useAuth();
  const destination = hasRole(['CONTROLEUR_PRESENCE']) ? '/attendance/scan' : hasRole(['PARENT']) ? '/parent-portal' : hasRole(['ENSEIGNANT']) ? '/students' : hasRole(['OUSTAZ']) ? '/quran-memorization' : hasRole(['SURVEILLANT_INTERNAT']) ? '/boarding' : hasRole(['ASSOCIATION_PARENTS']) ? '/ape' : '/';
  return <Navigate to={destination} replace />;
};

export const App: React.FC = () => (
  <AuthProvider>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/verifier/:code" element={<ReceiptVerificationPage />} />
        <Route path="/" element={<RequireAuth><FeaturesProvider><FeeProvider><Layout /></FeeProvider></FeaturesProvider></RequireAuth>}>
          <Route index element={<HomeRoute />} />
          <Route path="students" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT']}><StudentsPage /></RequireRoles>} />
          <Route path="parent-portal" element={<RequireRoles roles={['PARENT']}><ParentPortalPage /></RequireRoles>} />
          <Route path="academic-transition" element={<RequireRoles roles={['ADMIN','DIRECTEUR']}><AcademicTransitionPage /></RequireRoles>} />
          <Route path="parents" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><ParentsPage /></RequireRoles>} />
          <Route path="supplies" element={<RequireRoles roles={['ADMIN','DIRECTEUR','COMPTABLE']}><SuppliesPage /></RequireRoles>} />
          <Route path="kimono" element={<RequireRoles roles={['ADMIN','DIRECTEUR','COMPTABLE']}><ActivityPaymentsPage category="KIMONO" /></RequireRoles>} />
          <Route path="karate" element={<RequireRoles roles={['ADMIN','DIRECTEUR','COMPTABLE']}><ActivityPaymentsPage category="KARATE" /></RequireRoles>} />
          <Route path="transport" element={<RequireRoles roles={['ADMIN','DIRECTEUR','COMPTABLE']}><ActivityPaymentsPage category="TRANSPORT" /></RequireRoles>} />
          <Route path="evening-classes" element={<RequireRoles roles={['ADMIN','DIRECTEUR','COMPTABLE']}><ActivityPaymentsPage category="EVENING" /></RequireRoles>} />
          <Route path="refunds" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><RefundsPage /></RequireRoles>} />
          <Route path="discounts" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><DiscountsPage /></RequireRoles>} />
          <Route path="finance-control" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><FinanceControlPage /></RequireRoles>} />
          <Route path="cashbook" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><CashbookPage /></RequireRoles>} />
          <Route path="monthly-report" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><MonthlyReportPage /></RequireRoles>} />
          <Route path="salaries" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><SalariesPage /></RequireRoles>} />
          <Route path="registration-report" element={<RequireRoles roles={['ADMIN','DIRECTEUR','COMPTABLE']}><RegistrationReportPage /></RequireRoles>} />
          <Route path="teacher-badge" element={<RequireFeature feature="staffAttendance"><RequireRoles roles={['ENSEIGNANT', 'OUSTAZ', 'SURVEILLANT_INTERNAT', 'CONTROLEUR_PRESENCE', 'COMPTABLE']}><TeacherBadgePage /></RequireRoles></RequireFeature>} />
          <Route path="finances" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><FinancesPage /></RequireRoles>} />
          <Route path="grades" element={<RequireFeature feature="grades"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ENSEIGNANT']}><GradesPage /></RequireRoles></RequireFeature>} />
          <Route path="preschool" element={<RequireFeature feature="preschool"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE']}><PreschoolPage /></RequireRoles></RequireFeature>} />
          <Route path="islamic-life" element={<RequireFeature feature="islamicLife"><IslamicLifePage /></RequireFeature>} />
          <Route path="quran" element={<RequireFeature feature="quranReader"><Suspense fallback={<div className="p-8 text-sm text-slate-500">{t('Chargement…')}</div>}><QuranPage /></Suspense></RequireFeature>} />
          <Route path="quran-circles" element={<RequireFeature feature="quranCircles"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ']}><QuranCirclesPage /></RequireRoles></RequireFeature>} />
          <Route path="payments-history" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><PaymentsHistoryPage /></RequireRoles>} />
          <Route path="ape/history" element={<RequireFeature feature="ape"><RequireRoles roles={['ASSOCIATION_PARENTS', 'ADMIN', 'DIRECTEUR']}><ApeHistoryPage /></RequireRoles></RequireFeature>} />
          <Route path="ape" element={<RequireFeature feature="ape"><RequireRoles roles={['ASSOCIATION_PARENTS', 'ADMIN', 'DIRECTEUR']}><ApePage /></RequireRoles></RequireFeature>} />
          <Route path="boarding" element={<RequireFeature feature="boarding"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'SURVEILLANT_INTERNAT']}><BoardingPage /></RequireRoles></RequireFeature>} />
          <Route path="quran-memorization" element={<RequireFeature feature="quranMemorization"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ']}><QuranMemorizationPage /></RequireRoles></RequireFeature>} />
          <Route path="attendance" element={<RequireFeature feature="attendance"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ENSEIGNANT']}><AttendancePage /></RequireRoles></RequireFeature>} />
          <Route path="attendance/scan" element={<RequireFeature feature="attendance"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE']}><Suspense fallback={<div className="p-8 text-sm text-slate-500">{t("Chargement du scanner…")}</div>}><AttendanceScanPage /></Suspense></RequireRoles></RequireFeature>} />
          <Route path="classes" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT']}><ClassesPage /></RequireRoles>} />
          <Route path="class-lists" element={<RequireFeature feature="classLists"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT']}><ClassListsPage /></RequireRoles></RequireFeature>} />
          <Route path="users" element={<RequireRoles roles={['ADMIN']}><UsersPage /></RequireRoles>} />
          <Route path="fee-settings" element={<RequireRoles roles={['ADMIN','DIRECTEUR']}><FeeSettingsPage /></RequireRoles>} />
          <Route path="school-information" element={<SchoolInformationPage />} />
          <Route path="password" element={<PasswordPage />} />
          <Route path="messages" element={<RequireFeature feature="messages"><MessagesPage /></RequireFeature>} />
          <Route path="notifications" element={<RequireFeature feature="whatsapp"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><NotificationsPage /></RequireRoles></RequireFeature>} />
          <Route path="requests" element={<RequireFeature feature="requests"><RequestsPage /></RequireFeature>} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="staff-attendance" element={<RequireFeature feature="staffAttendance"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE']}><StaffAttendancePage /></RequireRoles></RequireFeature>} />
          <Route path="features" element={<RequireRoles roles={['ADMIN']}><FeaturesPage /></RequireRoles>} />
          <Route path="data-transfer" element={<RequireFeature feature="dataTransfer"><RequireRoles roles={['ADMIN']}><DataTransferPage /></RequireRoles></RequireFeature>} />
          <Route path="timetable" element={<RequireFeature feature="timetable"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE', 'ENSEIGNANT', 'OUSTAZ']}><TimetablePage /></RequireRoles></RequireFeature>} />
          <Route path="day-report" element={<RequireFeature feature="timetable"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE']}><DayReportPage /></RequireRoles></RequireFeature>} />
          <Route path="planete" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR']}><PlanetePage /></RequireRoles>} />
          <Route path="backups" element={<RequireRoles roles={['ADMIN']}><BackupsPage /></RequireRoles>} />
        </Route>
        <Route path="*" element={<HomeByRole />} />
      </Routes>
    </BrowserRouter>
  </AuthProvider>
);

export default App;
