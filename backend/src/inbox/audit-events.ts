import { InboxCategory, InboxEvent } from './inbox-events';

type Audit = { id: string; action: string; entityId: string; actorId: string; actorName: string; reason: string | null; details: string };
type Db = any;

export const money = (value: unknown) => `${Math.round(Number(value) || 0).toLocaleString('fr-FR').replace(/[\u00a0\u202f]/g, ' ')} F`;

function parse(details: string): Record<string, any> {
  try { const value = JSON.parse(details); return value && typeof value === 'object' ? value : {}; } catch { return {}; }
}

async function pupil(db: Db, id?: string | null) {
  if (!id) return null;
  const row = await db.student.findUnique({ where: { id }, select: { id: true, firstName: true, lastName: true, enrollments: { where: { status: 'REGISTERED', academicYear: { isCurrent: true } }, select: { classroomId: true }, take: 1 } } });
  return row ? { id: row.id, name: `${row.firstName} ${row.lastName}`.trim(), classroomId: row.enrollments[0]?.classroomId as string | undefined } : null;
}

async function invoicePupil(db: Db, invoiceId?: string | null) {
  if (!invoiceId) return null;
  const invoice = await db.invoice.findUnique({ where: { id: invoiceId }, select: { studentId: true, title: true, invoiceNumber: true } });
  return invoice ? { ...invoice, pupil: await pupil(db, invoice.studentId) } : null;
}

/** Teachers of a class (main teacher and the other teachers of the class), by application id. */
async function teachers(db: Db, classroomId?: string | null) {
  if (!classroomId) return [];
  const classroom = await db.classroom.findUnique({ where: { id: classroomId }, select: { teacherId: true, coTeachers: { select: { userId: true } } } });
  return [classroom?.teacherId, ...(classroom?.coTeachers || []).map((row: { userId: string }) => row.userId)].filter(Boolean) as string[];
}

const ADMIN_LABELS: Record<string, string> = {
  FEATURE_ENABLED: 'Module activé', FEATURE_DISABLED: 'Module désactivé', FEE_SETTINGS_UPDATED: 'Paramètres des tarifs modifiés',
  ACADEMIC_YEAR_PREPARED: 'Nouvelle année scolaire préparée', ACADEMIC_YEAR_REENROLLED: 'Réinscriptions de l’année enregistrées', ACADEMIC_YEAR_ACTIVATED: 'Année scolaire activée',
  STAFF_DOOR_CONFIGURED: 'Badge de la porte du personnel modifié', SUPPLY_ARTICLE_CREATE: 'Article de fournitures créé', SUPPLY_ARTICLE_UPDATE: 'Article de fournitures modifié',
  INVOICE_PERIOD_CONFIRMED: 'Mois d’une facture confirmé', CLASS_TEACHERS_CHANGED: 'Professeurs d’une classe modifiés',
  RECEIPT_STAMP_SAVED: 'Cachet et signature des reçus modifiés', STUDENT_GUARDIANS_CHANGED: 'Responsables d’un élève modifiés',
  CASHBOOK_ENTRY_CREATED: 'Dépense ou entrée enregistrée', CASHBOOK_ENTRY_UPDATED: 'Dépense ou entrée corrigée', CASHBOOK_ENTRY_CANCELLED: 'Dépense ou entrée annulée',
  CASHBOOK_CATEGORY_CREATED: 'Catégorie de dépenses créée', CASHBOOK_CATEGORY_UPDATED: 'Catégorie de dépenses modifiée',
  PRESCHOOL_PICKUP_UNLISTED: 'Enfant récupéré par une personne hors liste', PRESCHOOL_PICKUP_PERSON_ADDED: 'Personne autorisée ajoutée (maternelle)',
  PRESCHOOL_PICKUP_PERSON_CHANGED: 'Personne autorisée modifiée (maternelle)', PRESCHOOL_HEALTH_PROFILE_UPDATED: 'Fiche santé d’un enfant modifiée',
  QURAN_CIRCLE_CREATED: 'Halkha créée', QURAN_CIRCLE_UPDATED: 'Halkha modifiée', QURAN_CIRCLE_PUPILS_ASSIGNED: 'Élèves affectés à une halkha', OUSTAZ_HALKHAS_UPDATED: 'Halkhas d’un oustaz modifiées',
  HIJRI_ADJUSTMENT_CHANGED: 'Calendrier hégirien décalé',
  STUDENT_BOARDING_CHANGED: 'Élève passé interne ou externe', POCKET_MONEY_CANCELLED: 'Opération d’argent de poche annulée',
  APE_ENTRY_RECORDED: 'Opération saisie dans la caisse APE', APE_ENTRY_CANCELLED: 'Opération de la caisse APE annulée',
  EMPLOYEE_CREATED: 'Employé ajouté aux salaires', EMPLOYEES_IMPORTED: 'Liste du personnel importée', EMPLOYEE_UPDATED: 'Fiche d’un employé modifiée', SALARY_RATE_SET: 'Salaire d’un employé modifié',
  SALARY_PAID: 'Salaire versé', SALARY_PAYMENT_CANCELLED: 'Paiement de salaire annulé', MONTHLY_REPORT_CLOSED: 'Bilan du mois clôturé', MONTHLY_REPORT_REOPENED: 'Bilan du mois rouvert',
};
const ADMIN_LINKS: Record<string, string> = {
  FEATURE_ENABLED: '/features', FEATURE_DISABLED: '/features', FEE_SETTINGS_UPDATED: '/fee-settings', ACADEMIC_YEAR_PREPARED: '/academic-transition', ACADEMIC_YEAR_REENROLLED: '/academic-transition',
  ACADEMIC_YEAR_ACTIVATED: '/academic-transition', STAFF_DOOR_CONFIGURED: '/staff-attendance', SUPPLY_ARTICLE_CREATE: '/supplies', SUPPLY_ARTICLE_UPDATE: '/supplies',
  INVOICE_PERIOD_CONFIRMED: '/finances', CLASS_TEACHERS_CHANGED: '/classes', RECEIPT_STAMP_SAVED: '/school-information', STUDENT_GUARDIANS_CHANGED: '/students',
  CASHBOOK_ENTRY_CREATED: '/cashbook', CASHBOOK_ENTRY_UPDATED: '/cashbook', CASHBOOK_ENTRY_CANCELLED: '/cashbook', CASHBOOK_CATEGORY_CREATED: '/cashbook', CASHBOOK_CATEGORY_UPDATED: '/cashbook',
  PRESCHOOL_PICKUP_UNLISTED: '/preschool', PRESCHOOL_PICKUP_PERSON_ADDED: '/preschool', PRESCHOOL_PICKUP_PERSON_CHANGED: '/preschool', PRESCHOOL_HEALTH_PROFILE_UPDATED: '/preschool',
  QURAN_CIRCLE_CREATED: '/quran-circles', QURAN_CIRCLE_UPDATED: '/quran-circles', QURAN_CIRCLE_PUPILS_ASSIGNED: '/quran-circles', OUSTAZ_HALKHAS_UPDATED: '/quran-circles', HIJRI_ADJUSTMENT_CHANGED: '/islamic-life',
  STUDENT_BOARDING_CHANGED: '/boarding', POCKET_MONEY_CANCELLED: '/boarding',
  APE_ENTRY_RECORDED: '/ape', APE_ENTRY_CANCELLED: '/ape',
  EMPLOYEE_CREATED: '/salaries', EMPLOYEES_IMPORTED: '/salaries', EMPLOYEE_UPDATED: '/salaries', SALARY_RATE_SET: '/salaries', SALARY_PAID: '/salaries', SALARY_PAYMENT_CANCELLED: '/salaries',
  MONTHLY_REPORT_CLOSED: '/monthly-report', MONTHLY_REPORT_REOPENED: '/monthly-report',
};
const ADMIN_CATEGORY: Record<string, InboxCategory> = { SUPPLY_ARTICLE_CREATE: 'finances', SUPPLY_ARTICLE_UPDATE: 'finances', INVOICE_PERIOD_CONFIRMED: 'finances',
  CASHBOOK_ENTRY_CREATED: 'finances', CASHBOOK_ENTRY_UPDATED: 'finances', CASHBOOK_ENTRY_CANCELLED: 'finances', CASHBOOK_CATEGORY_CREATED: 'finances', CASHBOOK_CATEGORY_UPDATED: 'finances',
  EMPLOYEE_CREATED: 'finances', EMPLOYEES_IMPORTED: 'finances', EMPLOYEE_UPDATED: 'finances', SALARY_RATE_SET: 'finances', SALARY_PAID: 'finances', SALARY_PAYMENT_CANCELLED: 'finances', MONTHLY_REPORT_CLOSED: 'finances', MONTHLY_REPORT_REOPENED: 'finances' };
// Account and sign-in matters: the administrators only.
const SECURITY: Record<string, string> = {
  USER_SESSIONS_REVOKED: 'Sessions d’un utilisateur fermées', USERNAME_SENT: 'Identifiant envoyé par e-mail', ACCOUNT_PIN_SET: 'Code de verrouillage choisi',
  ACCOUNT_PIN_CHANGED: 'Code de verrouillage changé', ACCOUNT_PIN_LOCKED: 'Code de verrouillage bloqué', ACCOUNT_PIN_RESET: 'Code de verrouillage réinitialisé par l’administrateur', STAFF_DOOR_PUNCH_AWAY: 'Pointage à la porte loin de l’école ou sans position', CLASS_GROUPS_UPDATED: 'Groupes d’une classe modifiés', CLASS_GROUPS_SPLIT_BY_GENDER: 'Classe répartie en filles et garçons', CLASS_GROUP_PUPILS_MOVED: 'Élèves déplacés dans un groupe', CLASS_TEACHER_SUBJECT_SET: 'Matière d’un professeur dans une classe', ARABIC_CLASS_GROUPS_UPDATED: 'Groupes d’une classe d’arabe modifiés', ARABIC_CLASS_GROUPS_SPLIT_BY_GENDER: 'Classe d’arabe répartie en filles et garçons', ARABIC_CLASS_GROUP_PUPILS_MOVED: 'Élèves déplacés dans un groupe de classe d’arabe', ACCOUNT_PHONE_SAVED: 'Numéro de connexion enregistré',
  BACKUP_DOWNLOADED: 'Sauvegarde des données téléchargée', BACKUP_COPY_CREATED: 'Copie des données faite',
};
// Announced otherwise (payments are grouped by the reader), or internal steps without interest.
// Requests notify their own recipients when they are made, answered or withdrawn.
/** Payments recorded together: announced once by their audit, never one by one. */
export const GROUPED_PAYMENT_ACTIONS = ['PAYMENT_BATCH_SETTLED', 'FAMILY_PAYMENT_SETTLED', 'TUITION_YEAR_PAID'];
// EXTERNAL_IMPORT is announced by the import itself, once, with its counts.
const SILENT = new Set(['EXTERNAL_IMPORT', 'STUDENT_QURAN_LEVEL_UPDATED', 'POCKET_MONEY_DEPOSIT', 'POCKET_MONEY_WITHDRAWAL', 'TUITION_AUTO_STARTED', 'REQUEST_CREATED', 'REQUEST_DECIDED', 'REQUEST_CANCELLED']);

/** Turns a recorded business action into the notification of the accounts it concerns. */
export async function auditEvent(db: Db, audit: Audit): Promise<InboxEvent | null> {
  const details = parse(audit.details);
  const base = { sourceKey: `audit:${audit.id}`, actorId: audit.actorId };
  const by = ` — par ${audit.actorName}`;
  const why = audit.reason ? ` Motif : ${audit.reason}` : '';
  const action = audit.action;
  if (SILENT.has(action)) return null;

  switch (action) {
    case 'STUDENT_DELETED': {
      const student = details.student || {};
      const name = `${student.firstName || ''} ${student.lastName || ''}`.trim();
      return { ...base, category: 'eleves', title: 'Élève supprimé', body: `${name || student.matricule || 'Élève'}${student.matricule && name ? ` (${student.matricule})` : ''}${by}.${why}`, link: '/students' };
    }
    case 'STUDENT_DUPLICATE_OVERRIDE': {
      const student = await pupil(db, audit.entityId);
      return { ...base, category: 'eleves', title: 'Élève enregistré malgré un doublon possible', body: `${student?.name || 'Élève'}${by}.${why}`, link: '/students' };
    }
    case 'STUDENT_DEPARTED': {
      const student = await pupil(db, audit.entityId);
      return { ...base, category: 'eleves', title: 'Départ d’un élève', body: `${student?.name || 'Élève'}${details.departedOn ? ` le ${String(details.departedOn).slice(0, 10)}` : ''}${by}.${why}`, link: '/refunds', userIds: await teachers(db, student?.classroomId) };
    }
    case 'PAYMENT_BATCH_SETTLED':
    case 'FAMILY_PAYMENT_SETTLED':
    case 'TUITION_YEAR_PAID': {
      const payments: { invoiceId: string; paymentNumber: string; amount: number }[] = Array.isArray(details.payments) ? details.payments : [];
      const invoices = await Promise.all(payments.map(row => invoicePupil(db, row.invoiceId)));
      const pupils = [...new Set(invoices.map(invoice => invoice?.pupil?.name).filter(Boolean))];
      return { ...base, category: 'finances', title: `Paiement reçu : ${money(details.total)}`, body: `${pupils.join(', ') || 'Élève'} — ${payments.length} facture(s). Reçus ${payments.map(row => row.paymentNumber).slice(0, 4).join(', ')}${payments.length > 4 ? '…' : ''}${by}.`,
        link: '/finances', parentLink: '/parent-portal', studentIds: [...new Set(invoices.map(invoice => invoice?.studentId).filter(Boolean) as string[])] };
    }
    case 'PAYMENT_CANCELLED': {
      const payment = await db.payment.findUnique({ where: { id: audit.entityId }, select: { receivedById: true } });
      const invoice = await invoicePupil(db, details.invoiceId);
      return { ...base, category: 'finances', title: `Paiement annulé : ${money(details.amount)}`, body: `${invoice?.pupil?.name || 'Élève'} — reçu ${details.paymentNumber || ''} (${invoice?.title || 'facture'})${by}.${why}`, link: '/finance-control', studentIds: invoice ? [invoice.studentId] : [], keycloakIds: payment?.receivedById ? [payment.receivedById] : [] };
    }
    case 'PAYMENT_CORRECTED': {
      const invoice = await invoicePupil(db, audit.entityId);
      return { ...base, category: 'finances', title: 'Paiement corrigé', body: `${invoice?.pupil?.name || 'Élève'} — ${invoice?.title || 'facture'} : ${money(details.originalAmount)} → ${money(details.correctedAmount)}${by}.${why}`, link: '/finance-control', studentIds: invoice ? [invoice.studentId] : [] };
    }
    case 'INVOICE_CANCELLED': {
      const invoice = await invoicePupil(db, audit.entityId);
      return { ...base, category: 'finances', title: 'Facture annulée', body: `${invoice?.pupil?.name || 'Élève'} — ${details.invoiceNumber || invoice?.invoiceNumber || ''} (${money(details.amount)})${by}.${why}`, link: '/finance-control', studentIds: invoice ? [invoice.studentId] : [] };
    }
    case 'REFUND_RECORDED': {
      const invoice = await invoicePupil(db, details.invoiceId);
      return { ...base, category: 'finances', title: `Remboursement : ${money(details.amount)}`, body: `${invoice?.pupil?.name || 'Élève'} — ${invoice?.title || 'facture'}${by}.${why}`, link: '/refunds', studentIds: invoice ? [invoice.studentId] : [] };
    }
    case 'PAYMENT_PLAN_SAVED': {
      const invoice = await invoicePupil(db, audit.entityId);
      return { ...base, category: 'finances', title: 'Échéancier de paiement', body: `${invoice?.pupil?.name || 'Élève'} — ${invoice?.title || 'facture'}${by}.`, link: '/finance-control', studentIds: invoice ? [invoice.studentId] : [] };
    }
    case 'SUPPLIES_SALE': {
      const invoice = await invoicePupil(db, audit.entityId);
      return { ...base, category: 'finances', title: `Fournitures vendues : ${money(details.amount)}`, body: `${invoice?.pupil?.name || 'Élève'} — ${invoice?.invoiceNumber || ''}${by}.`, link: '/supplies' };
    }
    case 'STUDENT_DISCOUNT_GRANTED':
    case 'STUDENT_DISCOUNT_REVOKED': {
      const student = await pupil(db, details.studentId);
      // Staff only: a discount is a decision of the school, the family hears it from the school.
      return { ...base, category: 'finances', title: action === 'STUDENT_DISCOUNT_GRANTED' ? 'Réduction accordée' : 'Réduction retirée', body: `${student?.name || 'Élève'}${by}.${why}`, link: '/discounts' };
    }
    case 'CASH_CLOSED':
      return { ...base, category: 'finances', title: 'Caisse clôturée', body: `Journée du ${String(details.day || '').slice(0, 10) || 'jour'}${details.expectedCash != null ? ` : ${money(details.expectedCash)} en espèces attendus` : ''}${by}.${why}`, link: '/finance-control' };
    case 'TUITION_AUTO_COMPLETED':
      return { ...base, category: 'finances', title: 'Mensualités générées', body: `${details.month || audit.entityId} : ${details.createdCount ?? 0} facture(s) créée(s)${details.toReview ? `, ${details.toReview} à vérifier` : ''}${details.errors ? `, ${details.errors} classe(s) en erreur` : ''} (automatique).`, link: '/finances' };
    case 'TUITION_BATCH_GENERATED': {
      const classroom = await db.classroom.findUnique({ where: { id: audit.entityId }, select: { name: true } });
      return { ...base, category: 'finances', title: 'Mensualités générées', body: `${classroom?.name || 'Classe'} — ${details.month || ''} : ${details.createdCount ?? 0} facture(s) créée(s)${by}.`, link: '/finances' };
    }
    case 'CLASS_TEACHERS_CHANGED': {
      const added: string[] = Array.isArray(details.added) ? details.added : [];
      return { ...base, category: 'administration', title: ADMIN_LABELS[action], body: `${details.classroom || 'Classe'}${by}.`, link: '/classes', userIds: added };
    }
  }
  if (action in SECURITY) {
    const user = await db.user.findFirst({ where: { OR: [{ keycloakId: audit.entityId }, { id: audit.entityId }] }, select: { firstName: true, lastName: true, username: true } });
    const name = user ? `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.username : details.username || '';
    return { ...base, category: 'securite', audience: 'admin', title: `${SECURITY[action]}${name ? ` : ${name}` : ''}`, body: `${audit.actorName}${why}`.trim(), link: action.startsWith('BACKUP_') ? '/backups' : '/users' };
  }
  // Everything else: the administration only.
  const label = ADMIN_LABELS[action] || action.toLowerCase().replace(/_/g, ' ').replace(/^./, letter => letter.toUpperCase());
  const subject = [details.key, details.name, details.month, details.year, details.amount != null ? money(details.amount) : null]
    .filter(value => value != null && value !== '' && typeof value !== 'object').map(String).slice(0, 3).join(' · ');
  return { ...base, category: ADMIN_CATEGORY[action] || 'administration', title: label, body: `${subject ? `${subject} — ` : ''}Par ${audit.actorName}.${why}`, link: ADMIN_LINKS[action] || '/' };
}
