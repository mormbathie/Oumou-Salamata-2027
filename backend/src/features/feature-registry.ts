// Optional modules the administrator can switch on or off. Data is never deleted: switching a module
// back on restores it. The core (pupils, parents, classes, users) and every money feature (invoices,
// payments, automatic monthly tuition, discounts, supplies, tariffs, refunds, cash closings, karate and
// kimono) are never listed here, so they can never be switched off.
export type FeatureDefinition = { key: string; label: string; description: string; category: string; parent?: string; defaultEnabled: boolean };

export const FEATURES: FeatureDefinition[] = [
  { key: 'classLists', category: 'Scolarité', label: 'Listes nominatives', description: 'Listes des élèves par classe, à l’écran, imprimées ou en Excel.', defaultEnabled: true },
  { key: 'grades', category: 'Scolarité', label: 'Notes et bulletins', description: 'Saisie des notes et bulletins trimestriels.', defaultEnabled: true },
  { key: 'attendance', category: 'Présences', label: 'Présences des élèves', description: 'Appel en classe et scan des QR codes des élèves.', defaultEnabled: true },
  { key: 'staffAttendance', category: 'Présences', label: 'Pointage des enseignants', description: 'Badges et pointage des arrivées et départs des enseignants.', defaultEnabled: true },
  { key: 'requests', category: 'Communication', label: 'Demandes', description: 'Demandes adressées à la direction ou à une personne (remise, annulation, dépense, absence…), avec leur réponse.', defaultEnabled: true },
  { key: 'messages', category: 'Communication', label: 'Messagerie', description: 'Messages entre les comptes, groupes et support des administrateurs. Les enseignants n’écrivent jamais aux parents.', defaultEnabled: true },
  { key: 'whatsapp', category: 'Communication', label: 'Messages WhatsApp aux parents', description: 'Messages préremplis (absence, reçu, relance, annonce) ouverts dans WhatsApp depuis le téléphone de l’école. Rien n’est envoyé automatiquement.', defaultEnabled: true },
  { key: 'dataTransfer', category: 'Administration', label: 'Import / export Excel', description: 'Export complet et import de données au format Excel ou CSV.', defaultEnabled: true },
];

/** Keys that must never become optional: money and the school's core records. */
export const ALWAYS_ON = ['finances', 'invoices', 'payments', 'autoTuition', 'tuition', 'discounts', 'supplies', 'fees', 'feeSettings', 'refunds', 'cashClosing', 'cashbook', 'activities', 'karate', 'kimono', 'students', 'parents', 'classes', 'users'];

export const FEATURE_KEYS = new Set(FEATURES.map(feature => feature.key));
