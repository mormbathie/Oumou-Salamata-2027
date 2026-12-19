import { ProfileAvatar } from './AccountDossier';
import { navigationVisuals, navigationCategories } from './navigation';
import api from '../services/api';
import { school } from '../config/school';
import { t } from "../i18n/index";
import React, { useState, useEffect, useRef } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import { LogOut, Shield, Menu, Search, X } from 'lucide-react';
import { CommandPalette } from './CommandPalette';
import { useAuth } from '../auth/AuthContext';
import { useFeatures } from '../auth/FeaturesContext';
import { AdhanScheduler } from './islamic/IslamicWidgets';
import { LanguageSelector } from './LanguageSelector';
import { NotificationBell } from './NotificationBell';
import { ChatWidget } from './ChatWidget';
import { LiveProvider } from '../live/LiveContext';
import { installBackButton, registerBackCloser } from '../live/backButton';
import { roleLabel } from '../i18n';
import { OfflineBanner } from './OfflineBanner';

const roleNames = ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT', 'CONTROLEUR_PRESENCE', 'OUSTAZ', 'SURVEILLANT_INTERNAT', 'ASSOCIATION_PARENTS'];

export const Layout: React.FC = () => {
  const { user, logout, hasRole } = useAuth();
  const { isEnabled } = useFeatures();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const content = useRef<HTMLElement>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('school_sidebar_collapsed') === 'true'; } catch { return false; }
  });
  const toggleSidebar = () => setSidebarCollapsed(value => {
    try { localStorage.setItem('school_sidebar_collapsed', String(!value)); } catch { /* Preference is optional. */ }
    return !value;
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // The phone's "back" button closes the open window or menu before leaving the page.
  useEffect(() => installBackButton(), []);
  useEffect(() => registerBackCloser('mobile-menu', () => setMobileMenuOpen(false)), []);
  // The home's "Plus" button opens every module.
  useEffect(() => { const open = () => setMobileMenuOpen(true); window.addEventListener('open-mobile-menu', open); return () => window.removeEventListener('open-mobile-menu', open); }, []);
  const [yearName, setYearName] = useState(school.year.replace('/', ' - '));
  useEffect(() => { let active = true; const loadYear = () => { api.get('/classes/current-year').then(r => { if (active && r.data?.name) setYearName(r.data.name); }).catch(() => {}); }; loadYear(); window.addEventListener('academic-year-changed', loadYear); return () => { active = false; window.removeEventListener('academic-year-changed', loadYear); }; }, []);
  const activeRole = user?.roles?.find((role) => roleNames.includes(role.toUpperCase()))?.toUpperCase();
  const visibleRole = roleLabel(activeRole || 'User');
  const navItems = [
    // Outside the office, "/" is a phone home reached from the bottom tabs only.
    { to: '/', label: hasRole(['ADMIN', 'DIRECTEUR', 'COMPTABLE']) ? t("Dashboard") : t('Accueil'), icon: navigationVisuals['/'].icon, roles: roleNames },
    { to: '/students', label: t("Enrollment & Students"), icon: navigationVisuals['/students'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT'] },
    { to: '/parent-portal', label: 'Espace parents', icon: navigationVisuals['/parent-portal'].icon, roles: ['PARENT'] },
    { to: '/academic-transition', label: 'Passage d’année', icon: navigationVisuals['/academic-transition'].icon, roles: ['ADMIN', 'DIRECTEUR'] },
    { to: '/parents', label: t("Parents & Guardians"), icon: navigationVisuals['/parents'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/supplies', label: t('Fournitures scolaires'), icon: navigationVisuals['/supplies'].icon, roles: ['ADMIN','DIRECTEUR','COMPTABLE'] },
    { to: '/kimono', label: t('Kimono sales'), icon: navigationVisuals['/kimono'].icon, roles: ['ADMIN','DIRECTEUR','COMPTABLE'] },
    { to: '/karate', label: t('Monthly karate payments'), icon: navigationVisuals['/karate'].icon, roles: ['ADMIN','DIRECTEUR','COMPTABLE'] },
    { to: '/transport', label: t('Transport : paiements mensuels'), icon: navigationVisuals['/transport'].icon, roles: ['ADMIN','DIRECTEUR','COMPTABLE'] },
    { to: '/evening-classes', label: t('Cours du soir : paiements mensuels'), icon: navigationVisuals['/evening-classes'].icon, roles: ['ADMIN','DIRECTEUR','COMPTABLE'] },
    { to: '/refunds', label: t('Départs et remboursements'), icon: navigationVisuals['/refunds'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/discounts', label: t('Réductions et cas sociaux'), icon: navigationVisuals['/discounts'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/ape', feature: 'ape', label: t('Caisse de l’APE'), icon: navigationVisuals['/ape'].icon, roles: ['ASSOCIATION_PARENTS', 'ADMIN', 'DIRECTEUR'] },
    { to: '/monthly-report', label: t('Bilan du mois'), icon: navigationVisuals['/monthly-report'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/cashbook', label: t('Dépenses et autres mouvements'), icon: navigationVisuals['/cashbook'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/salaries', label: t('Salaires'), icon: navigationVisuals['/salaries'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/finance-control', label: 'Contrôle financier', icon: navigationVisuals['/finance-control'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/registration-report', label: t('Synthèse des inscriptions'), icon: navigationVisuals['/registration-report'].icon, roles: ['ADMIN','DIRECTEUR','COMPTABLE'] },
    { to: '/teacher-badge', feature: 'staffAttendance', label: t('Mon pointage'), icon: navigationVisuals['/teacher-badge'].icon, roles: ['ENSEIGNANT', 'OUSTAZ', 'SURVEILLANT_INTERNAT', 'CONTROLEUR_PRESENCE', 'COMPTABLE'] },
    { to: '/finances', label: t("Invoices & Payments"), icon: navigationVisuals['/finances'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/grades', feature: 'grades', label: t("Grades & Report Cards"), icon: navigationVisuals['/grades'].icon, roles: ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT'] },
    { to: '/attendance', feature: 'attendance', label: t("Attendance & Absences"), icon: navigationVisuals['/attendance'].icon, roles: ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT'] },
    { to: '/attendance/scan', feature: 'attendance', label: t("Scan Student QR Codes"), icon: navigationVisuals['/attendance/scan'].icon, roles: ['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE'] },
    { to: '/classes', label: t("Classes & Subjects"), icon: navigationVisuals['/classes'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT'] },
    { to: '/preschool', feature: 'preschool', label: t('Préscolaire'), icon: navigationVisuals['/preschool'].icon, roles: ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE'] },
    { to: '/islamic-life', feature: 'islamicLife', label: t('Vie islamique'), icon: navigationVisuals['/islamic-life'].icon, roles: roleNames },
    { to: '/quran', feature: 'quranReader', label: t('Le Saint Coran'), icon: navigationVisuals['/quran'].icon, roles: roleNames },
    { to: '/boarding', feature: 'boarding', label: t('Internat'), icon: navigationVisuals['/boarding'].icon, roles: ['ADMIN', 'DIRECTEUR', 'SURVEILLANT_INTERNAT'] },
    { to: '/quran-circles', feature: 'quranCircles', label: t('Halkhas coraniques'), icon: navigationVisuals['/quran-circles'].icon, roles: ['ADMIN', 'DIRECTEUR', 'OUSTAZ'] },
    { to: '/quran-memorization', feature: 'quranMemorization', label: t('Mémorisation du Coran'), icon: navigationVisuals['/quran-memorization'].icon, roles: ['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ'] },
    { to: '/class-lists', feature: 'classLists', label: t('Listes nominatives'), icon: navigationVisuals['/class-lists'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT'] },
    { to: '/users', label: t("User Management"), icon: navigationVisuals['/users'].icon, roles: ['ADMIN'] },
    { to: '/timetable', feature: 'timetable', label: t('Emplois du temps'), icon: navigationVisuals['/timetable'].icon, roles: ['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE', 'ENSEIGNANT', 'OUSTAZ'] },
    { to: '/day-report', feature: 'timetable', label: t('Rapport de fin de journée'), icon: navigationVisuals['/day-report'].icon, roles: ['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE'] },
    { to: '/staff-attendance', feature: 'staffAttendance', label: t('Pointage du personnel'), icon: navigationVisuals['/staff-attendance'].icon, roles: ['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE'] },
    { to: '/messages', feature: 'messages', label: t('Messagerie'), icon: navigationVisuals['/messages'].icon, roles: roleNames },
    { to: '/requests', feature: 'requests', label: t('Demandes'), icon: navigationVisuals['/requests'].icon, roles: roleNames },
    { to: '/notifications', feature: 'whatsapp', label: t('Messages WhatsApp'), icon: navigationVisuals['/notifications'].icon, roles: ['ADMIN', 'DIRECTEUR', 'COMPTABLE'] },
    { to: '/features', label: t('Modules et fonctionnalités'), icon: navigationVisuals['/features'].icon, roles: ['ADMIN'] },
    { to: '/data-transfer', feature: 'dataTransfer', label: t("Import / Export"), icon: navigationVisuals['/data-transfer'].icon, roles: ['ADMIN'] },
    { to: '/planete', label: t('Export vers PLANETE 3'), icon: navigationVisuals['/planete'].icon, roles: ['ADMIN', 'DIRECTEUR'] },
    { to: '/backups', label: t('Sauvegardes'), icon: navigationVisuals['/backups'].icon, roles: ['ADMIN'] },
    { to: '/fee-settings', label: 'Paramètres des tarifs', icon: navigationVisuals['/fee-settings'].icon, roles: ['ADMIN','DIRECTEUR'] },
    { to: '/school-information', label: t('School information and fees'), icon: navigationVisuals['/school-information'].icon, roles: roleNames },
    { to: '/profile', label: t("My Profile"), icon: navigationVisuals['/profile'].icon, roles: roleNames },
    { to: '/password', label: t("My Password"), icon: navigationVisuals['/password'].icon, roles: roleNames },
  ].filter((item) => hasRole(item.roles) && (!('feature' in item) || isEnabled(String(item.feature))));

  const groups = navigationCategories.map(category => ({ ...category, items: category.routes.filter(route => route !== '/' || hasRole(['ADMIN', 'DIRECTEUR', 'COMPTABLE'])).map(route => navItems.find(item => item.to === route)).filter((item): item is typeof navItems[number] => Boolean(item)) })).filter(category => category.items.length);

  const mobileShortNames: Record<string, string> = { '/': 'Accueil', '/parent-portal': 'Mes enfants', '/students': 'Élèves', '/finances': 'Paiements', '/attendance/scan': 'Scanner', '/attendance': 'Présences', '/grades': 'Notes', '/profile': 'Profil', '/teacher-badge': 'Badger', '/quran-memorization': 'Hifz', '/quran': 'Coran', '/islamic-life': 'Prières', '/boarding': 'Internat', '/ape': 'APE', '/messages': 'Messages' };
  const mobilePriority = activeRole === 'PARENT' ? ['/', '/parent-portal', '/messages', '/profile'] : activeRole === 'ENSEIGNANT' ? ['/', '/students', '/grades', '/profile'] : activeRole === 'CONTROLEUR_PRESENCE' ? ['/', '/attendance/scan', '/attendance', '/profile'] : activeRole === 'ASSOCIATION_PARENTS' ? ['/', '/ape', '/profile'] : activeRole === 'SURVEILLANT_INTERNAT' ? ['/', '/boarding', '/islamic-life', '/profile'] : activeRole === 'OUSTAZ' ? ['/', '/quran-memorization', '/quran', '/profile'] : ['/', '/students', '/finances', '/attendance/scan', '/attendance', '/profile'];
  const mobileTabs = mobilePriority
    .map(to => navItems.find(item => item.to === to)).filter((item): item is typeof navItems[number] => Boolean(item)).slice(0, 4);
  const currentPage = navItems.find(item => item.to === pathname);
  // Pages outside the menu still name themselves in the phone's top bar.
  const pageTitles: Record<string, string> = { '/payments-history': 'Historique des paiements', '/ape/history': 'Historique APE' };
  const onMobileHome = pathname === '/' && !mobileMenuOpen;
  useEffect(() => {
    window.dispatchEvent(new Event('route-changed'));
    setMobileMenuOpen(false);
    if (window.matchMedia('(max-width: 767px)').matches) content.current?.scrollTo({ top: 0 });
  }, [pathname]);
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMenuOpen(false);
      // Ctrl+K (⌘K on a Mac): go to any module by typing a few letters.
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setPaletteOpen(open => !open); }
    };
    window.addEventListener('keydown', close); return () => window.removeEventListener('keydown', close);
  }, []);

  const handleLogout = () => {
    logout();
    navigate('/login', { replace: true });
  };

  return (
    <LiveProvider>
    <div className="mobile-app flex h-dvh min-h-0 overflow-hidden bg-slate-50 text-slate-800">
      <aside id="desktop-sidebar" aria-label={t('Menu principal')} data-collapsed={sidebarCollapsed} className={`hidden md:flex md:shrink-0 md:flex-col border-e border-slate-800 bg-slate-900 text-white shadow-xl transition-[width] duration-200 motion-reduce:transition-none ${sidebarCollapsed ? 'md:w-20' : 'md:w-64'}`}>
        <div className={`flex min-h-20 shrink-0 items-center gap-3 border-b border-slate-800 ${sidebarCollapsed ? 'justify-center px-2' : 'px-5'}`}>
          <img src={school.logo} alt={sidebarCollapsed ? school.shortName : ''} title={school.name} className="h-10 w-10 shrink-0 rounded-xl border border-white/10 bg-white object-contain" />
          {!sidebarCollapsed && <div className="min-w-0"><h1 className="text-sm font-bold leading-tight">{school.shortName}</h1><p className="mt-1 text-[10px] font-medium uppercase tracking-wider text-emerald-400">{t('School group')}</p></div>}
        </div>
        <nav aria-label={t('Navigation principale')} className={`hide-scrollbar min-h-0 flex-1 overflow-y-auto py-3 ${sidebarCollapsed ? 'px-2' : 'px-3'}`}>
          {groups.map((group, index) => <section key={group.id} aria-labelledby={`desktop-category-${group.id}`} className={index ? 'mt-3 border-t border-slate-800/80 pt-3' : ''}>
            <h2 id={`desktop-category-${group.id}`} className={sidebarCollapsed ? 'sr-only' : 'mb-2 px-3 text-[10px] font-bold uppercase tracking-[.12em] text-slate-400'}>{t(group.label)}</h2>
            <div className="space-y-1">{group.items.map(item => { const Icon = item.icon; const visual = navigationVisuals[item.to as keyof typeof navigationVisuals]; return <NavLink key={item.to} to={item.to} end={item.to === '/'} title={sidebarCollapsed ? item.label : undefined} aria-label={item.label} className={({isActive})=>`group flex min-h-12 items-center gap-3 rounded-xl text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 ${sidebarCollapsed ? 'justify-center px-1' : 'px-2.5'} ${isActive ? 'bg-emerald-600 text-white shadow-sm' : 'text-slate-300 hover:bg-slate-800 hover:text-white'}`}>
              {({isActive})=><><span aria-hidden="true" className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border shadow-sm ${isActive ? 'border-white/20 bg-white/15 text-white' : visual.color}`}><Icon className="h-5 w-5" strokeWidth={1.8} /></span><span className={sidebarCollapsed ? 'sr-only' : 'min-w-0 flex-1 leading-snug'}>{item.label}</span>{!sidebarCollapsed && isActive && <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-white/80" />}</>}
            </NavLink>; })}</div>
          </section>)}
        </nav>
        <div className={`shrink-0 border-t border-slate-800 bg-slate-950/50 ${sidebarCollapsed ? 'flex flex-col items-center gap-2 px-2 py-3' : 'p-4'}`}>
          {!sidebarCollapsed && <div className="mb-3 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400"><Shield className="h-3.5 w-3.5 text-emerald-400" />{t('Your session')}</div>}
          <div className={`flex min-w-0 items-center gap-2 ${sidebarCollapsed ? 'flex-col' : 'justify-between'}`}><button onClick={()=>navigate('/profile')} title={t('My Profile')} aria-label={t('My Profile')} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-500/25 bg-emerald-500/10 text-xs font-bold uppercase text-emerald-300"><ProfileAvatar fallback={user?.firstName?.[0] || user?.username?.[0] || 'U'} /></button>{!sidebarCollapsed && <div className="min-w-0 flex-1"><p className="truncate text-xs font-semibold text-white">{user?.firstName ? `${user.firstName} ${user.lastName || ''}` : user?.username}</p><p className="truncate text-[10px] text-slate-400">{visibleRole}</p></div>}<button onClick={handleLogout} title={t('Sign out')} aria-label={t('Sign out')} className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-800 hover:text-rose-400"><LogOut className="h-4 w-4" /></button></div>
        </div>
      </aside>

      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="sticky top-0 z-20 hidden md:flex min-h-14 items-center justify-between border-b border-slate-200 bg-white px-3 shadow-xs sm:h-16 sm:px-6">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4"><button onClick={toggleSidebar} aria-controls="desktop-sidebar" aria-expanded={!sidebarCollapsed} title={t(sidebarCollapsed ? 'Développer le menu' : 'Réduire le menu')} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-600 transition hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700" aria-label={t(sidebarCollapsed ? 'Développer le menu' : 'Réduire le menu')}><Menu className="h-5 w-5" /></button><div className="flex min-w-0 items-center gap-2"><span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-emerald-500" /><span className="truncate text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:text-xs">{t('School year {0}', [yearName])}</span></div><span className="hidden text-slate-300 sm:inline">|</span><span className="hidden text-xs text-slate-500 sm:inline">{t("Dakar, Senegal")}</span></div>
          <div className="flex shrink-0 items-center gap-2"><button type="button" onClick={() => setPaletteOpen(true)} aria-label={t('Rechercher un module')} title={t('Rechercher un module (Ctrl+K)')} className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:border-emerald-300 xl:hidden"><Search className="h-4 w-4" /></button><button type="button" onClick={() => setPaletteOpen(true)} className="hidden h-10 w-64 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-500 hover:border-emerald-300 xl:flex"><Search className="h-4 w-4" /><span className="flex-1 text-start">{t('Rechercher un module…')}</span><kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 text-[10px]">Ctrl K</kbd></button><NotificationBell /><LanguageSelector /></div><span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-100 px-2.5 py-1 text-[10px] font-medium text-emerald-800 sm:text-xs">{visibleRole}</span>
        </header>
        <CommandPalette items={groups.flatMap(group => group.items.map(item => ({ to: item.to, label: item.label, group: t(group.label), icon: item.icon })))} open={paletteOpen} onClose={() => setPaletteOpen(false)} />
        {/* Phone top bar: logo, page name, bell and profile; green on the home so it runs into the home's band. */}
        <header className={`mobile-topbar z-20 flex shrink-0 items-center justify-between gap-2 px-4 md:hidden ${onMobileHome ? 'bg-emerald-700 text-white' : 'border-b border-slate-200 bg-white'}`}>
          <div className="flex min-w-0 items-center gap-2.5"><img src={school.logo} alt="" className="h-10 w-10 shrink-0 rounded-xl border border-emerald-100 bg-white object-contain" /><div className="min-w-0"><p className={`truncate text-sm font-bold ${onMobileHome ? 'text-white' : 'text-slate-900'}`}>As Sakina</p><p className={`truncate text-xs ${onMobileHome ? 'text-emerald-100' : 'text-slate-500'}`}>{mobileMenuOpen ? t('Tous les modules') : currentPage?.label || (pageTitles[pathname] ? t(pageTitles[pathname]) : school.shortName)}</p></div></div>
          <div className="flex shrink-0 items-center gap-2"><span className={onMobileHome ? 'rounded-full bg-white' : ''}><NotificationBell tone="plain" /></span><button onClick={() => navigate('/profile')} aria-label={t('My Profile')} className="flex h-11 w-11 items-center justify-center rounded-full bg-emerald-100 font-bold uppercase text-emerald-800"><ProfileAvatar fallback={user?.firstName?.[0] || user?.username?.[0] || 'U'} /></button></div>
        </header>
        <OfflineBanner />
        <main ref={content} className="mobile-content hide-scrollbar min-h-0 min-w-0 flex-1 overflow-y-auto bg-slate-100/60 p-4 sm:p-6"><Outlet /></main>
        <AdhanScheduler enabled={isEnabled('islamicLife')} />
        {mobileMenuOpen && <section data-back-layer="mobile-menu" aria-label={t('Tous les modules')} className="mobile-modules absolute inset-x-0 z-[45] overflow-y-auto bg-slate-50 p-4 md:hidden">
          <div className="mb-5 flex items-center justify-between gap-2"><div className="min-w-0"><h2 className="text-xl font-bold text-slate-900">{t('Tous les modules')}</h2><p className="truncate text-sm text-slate-500">{visibleRole} · {yearName}</p></div><div className="flex shrink-0 items-center gap-2"><LanguageSelector /><button onClick={() => setMobileMenuOpen(false)} aria-label={t('Close menu')} className="rounded-xl border bg-white p-3"><X className="h-5 w-5" /></button></div></div>
          <nav aria-label={t('Tous les modules')} className="space-y-6">{groups.map(group=><section key={group.id} aria-labelledby={`mobile-category-${group.id}`}><h3 id={`mobile-category-${group.id}`} className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-500">{t(group.label)}</h3><div className="grid grid-cols-4 gap-x-2 gap-y-4 rounded-2xl bg-white px-2 py-4">{group.items.map(item=>{const Icon=item.icon; const visual=navigationVisuals[item.to as keyof typeof navigationVisuals]; return <NavLink key={item.to} to={item.to} end={item.to==='/'} onClick={()=>setMobileMenuOpen(false)} className={({isActive})=>`flex min-w-0 flex-col items-center gap-1.5 text-center text-[11px] font-semibold leading-tight active:scale-95 transition ${isActive?'text-emerald-800':'text-slate-700'}`}>{({isActive})=><><span className={`flex h-14 w-14 items-center justify-center rounded-full border ${isActive ? 'border-emerald-600 bg-emerald-600 text-white' : visual.light}`}><Icon className="h-6 w-6" strokeWidth={1.8}/></span><span className="line-clamp-2">{mobileShortNames[item.to] && item.to !== '/parent-portal' ? t(mobileShortNames[item.to]) : item.label}</span></>}</NavLink>;})}</div></section>)}</nav>
          <button onClick={handleLogout} className="mt-5 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-white text-sm font-semibold text-rose-700"><LogOut className="h-5 w-5" />{t('Sign out')}</button>
        </section>}
        <nav aria-label={t('Navigation mobile')} className="mobile-bottom-nav z-30 flex shrink-0 border-t border-slate-200 bg-white px-1 md:hidden">
          {mobileTabs.map(item => { const Icon = item.icon; return <NavLink key={item.to} to={item.to} end={item.to === '/'} onClick={() => setMobileMenuOpen(false)} className={({ isActive }) => `flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 text-[11px] font-semibold ${isActive && !mobileMenuOpen ? 'text-emerald-800' : 'text-slate-500'}`}>{({ isActive }) => <><span className={`flex h-8 w-14 items-center justify-center rounded-full transition ${isActive && !mobileMenuOpen ? 'bg-emerald-100' : ''}`}><Icon className="h-5 w-5" /></span><span>{t(mobileShortNames[item.to] || item.label)}</span></>}</NavLink>; })}
          <button onClick={() => setMobileMenuOpen(value => !value)} aria-expanded={mobileMenuOpen} className={`flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 text-[11px] font-semibold ${mobileMenuOpen ? 'text-emerald-800' : 'text-slate-500'}`}><span className={`flex h-8 w-14 items-center justify-center rounded-full transition ${mobileMenuOpen ? 'bg-emerald-100' : ''}`}><Menu className="h-5 w-5" /></span><span>{t('Menu')}</span></button>
        </nav>
      </div>
    </div>
    {isEnabled('messages') && !mobileMenuOpen && <ChatWidget />}
    </LiveProvider>
  );
};
