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
  { key: 'timetable', category: 'Présences', label: 'Emplois du temps et rapport de fin de journée', description: 'Emploi du temps de chaque classe et de chaque enseignant (le pointage en déduit les jours de cours), cours non assurés et incidents en classe.', defaultEnabled: true },
  { key: 'requests', category: 'Communication', label: 'Demandes', description: 'Demandes adressées à la direction ou à une personne (remise, annulation, dépense, absence…), avec leur réponse.', defaultEnabled: true },
  { key: 'messages', category: 'Communication', label: 'Messagerie', description: 'Messages entre les comptes, groupes et support des administrateurs. Les enseignants n’écrivent jamais aux parents.', defaultEnabled: true },
  { key: 'whatsapp', category: 'Communication', label: 'Messages WhatsApp aux parents', description: 'Messages préremplis (absence, reçu, relance, annonce) ouverts dans WhatsApp depuis le téléphone de l’école. Rien n’est envoyé automatiquement.', defaultEnabled: true },
  { key: 'preschool', category: 'Préscolaire', label: 'Préscolaire', description: 'Page des élèves de la maternelle (TPS, PS, MS, GS).', defaultEnabled: true },
  { key: 'preschool.pickups', parent: 'preschool', category: 'Préscolaire', label: 'Personnes autorisées et sorties', description: 'Qui peut récupérer chaque enfant, et registre de qui l’a récupéré.', defaultEnabled: true },
  { key: 'preschool.diary', parent: 'preschool', category: 'Préscolaire', label: 'Cahier de liaison', description: 'Repas, sieste, humeur, activités et message du jour, visibles par les parents.', defaultEnabled: true },
  { key: 'preschool.health', parent: 'preschool', category: 'Préscolaire', label: 'Santé et allergies', description: 'Allergies, traitements, contacts d’urgence et passages à l’infirmerie.', defaultEnabled: true },
  { key: 'islamicLife', category: 'Vie islamique', label: 'Vie islamique', description: 'Date hégirienne, heures de prière, verset et hadith du jour, mode Ramadan et fêtes islamiques.', defaultEnabled: true },
  { key: 'quranReader', category: 'Vie islamique', label: 'Le Saint Coran', description: 'Lecture du Coran : pages du Mushaf de Médine, texte arabe, traduction française et récitation.', defaultEnabled: true },
  { key: 'quranCircles', category: 'Vie islamique', label: 'Halkhas coraniques', description: 'Halkhas de l’école, élèves de chaque halkha et oustaz qui en a la charge.', defaultEnabled: true },
  { key: 'quranMemorization', category: 'Vie islamique', label: 'Mémorisation du Coran', description: 'Sourates apprises par élève, progression par classe ou halkha et fiche à imprimer (le bulletin ne change pas).', defaultEnabled: true },
  { key: 'boarding', category: 'Internat', label: 'Internat', description: 'Internes (cochés par la direction, sans effet sur les tarifs), chambres, lits et argent de poche.', defaultEnabled: true },
  { key: 'boarding.rollCall', parent: 'boarding', category: 'Internat', label: 'Appel du soir', description: 'Présence des internes le soir.', defaultEnabled: true },
  { key: 'boarding.leaves', parent: 'boarding', category: 'Internat', label: 'Sorties et visites', description: 'Sorties autorisées, retours et visites des parents.', defaultEnabled: true },
  { key: 'boarding.health', parent: 'boarding', category: 'Internat', label: 'Santé (infirmerie)', description: 'Passages à l’infirmerie et soins donnés.', defaultEnabled: true },
  { key: 'ape', category: 'Association des parents', label: 'Caisse de l’APE', description: 'Entrées (dont le reversement de la ligne APE des factures) et dépenses de l’association, tenues à part de la caisse de l’école.', defaultEnabled: true },
  { key: 'dataTransfer', category: 'Administration', label: 'Import / export Excel', description: 'Export complet et import de données au format Excel ou CSV.', defaultEnabled: true },
];

/** Keys that must never become optional: money and the school's core records. */
export const ALWAYS_ON = ['finances', 'invoices', 'payments', 'autoTuition', 'tuition', 'discounts', 'supplies', 'fees', 'feeSettings', 'refunds', 'cashClosing', 'cashbook', 'activities', 'karate', 'kimono', 'students', 'parents', 'classes', 'users'];

export const FEATURE_KEYS = new Set(FEATURES.map(feature => feature.key));
