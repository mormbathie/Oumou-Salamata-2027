import { plain } from './values';

export type ImportKind = 'students' | 'payments' | 'grades' | 'staff';
export type Field = { key: string; label: string; required?: boolean; hint?: string; names: string[] };

/** What each import understands, and the column titles usually found in other files. */
export const FIELDS: Record<ImportKind, { label: string; description: string; fields: Field[] }> = {
  students: {
    label: 'Élèves et parents',
    description: 'Une ligne par élève, avec son parent. Les parents déjà connus sont retrouvés par leur téléphone. Chaque élève reçoit un matricule de l’école (OS-…), comme une inscription à l’écran.',
    fields: [
      { key: 'lastName', label: 'Nom de l’élève', required: true, names: ['nom', 'nom eleve', 'nom de l eleve', 'nom famille', 'last name', 'nom de famille'] },
      { key: 'firstName', label: 'Prénom de l’élève', required: true, names: ['prenom', 'prenoms', 'prenom eleve', 'prenom de l eleve', 'first name'] },
      { key: 'fullName', label: 'Prénom et nom ensemble', hint: 'Si une seule colonne contient « Prénom Nom » : le dernier mot est pris comme nom.', names: ['nom complet', 'prenom et nom', 'prenom nom', 'nom et prenom', 'eleve', 'nom prenom', 'noms et prenoms', 'nom et prenoms'] },
      { key: 'gender', label: 'Sexe', required: true, hint: 'M / F, Garçon / Fille…', names: ['sexe', 'genre', 'gender', 'g f', 'm f'] },
      { key: 'dateOfBirth', label: 'Date de naissance', required: true, names: ['date de naissance', 'date naissance', 'ne le', 'nee le', 'ne e le', 'naissance', 'ddn', 'date de nais'] },
      { key: 'placeOfBirth', label: 'Lieu de naissance', names: ['lieu de naissance', 'lieu naissance', 'ne a', 'lieu'] },
      { key: 'classroom', label: 'Classe', hint: 'Le nom d’une classe de l’année en cours (CI, CP A…).', names: ['classe', 'niveau', 'class', 'section'] },
      { key: 'enrollmentDate', label: 'Date d’inscription cette année', hint: 'Sert à facturer les mois déjà écoulés (un mois avant l’inscription n’est jamais facturé). Vide : aujourd’hui.', names: ['date d inscription', 'date inscription', 'inscrit le', 'date d entree', 'date entree', 'entree'] },
      { key: 'address', label: 'Adresse', names: ['adresse', 'quartier', 'domicile'] },
      { key: 'parentName', label: 'Parent : prénom et nom', required: true, hint: 'Ou séparés dans les deux colonnes suivantes.', names: ['parent', 'nom du parent', 'tuteur', 'nom tuteur', 'pere', 'nom du pere', 'responsable', 'nom parent'] },
      { key: 'parentFirstName', label: 'Parent : prénom', names: ['prenom parent', 'prenom du parent', 'prenom pere', 'prenom tuteur'] },
      { key: 'parentLastName', label: 'Parent : nom', names: ['nom parent', 'nom du parent', 'nom pere', 'nom tuteur'] },
      { key: 'parentPhone', label: 'Parent : téléphone', required: true, names: ['telephone', 'tel', 'telephone parent', 'tel parent', 'contact', 'numero parent', 'telephone pere', 'tel pere', 'portable', 'mobile', 'telephone tuteur'] },
      { key: 'parentEmail', label: 'Parent : e-mail', names: ['email', 'e mail', 'mail', 'email parent', 'courriel'] },
      { key: 'parentRelation', label: 'Parent : lien (Père, Mère, Tuteur)', names: ['lien', 'lien de parente', 'relation', 'qualite'] },
      { key: 'parentProfession', label: 'Parent : profession', names: ['profession', 'profession parent', 'metier', 'profession pere'] },
    ],
  },
  payments: {
    label: 'Paiements déjà reçus',
    description: 'Une ligne par paiement. L’élève est retrouvé par son matricule ou par son nom exact. Le paiement va sur la facture du mois indiqué (créée avec les tarifs et réductions de l’école si elle manque), sur l’inscription, ou sur les plus anciennes factures impayées. Une journée de caisse clôturée n’est jamais modifiée.',
    fields: [
      { key: 'matricule', label: 'Matricule de l’élève', hint: 'Matricule de l’application (OS-2026-0001).', names: ['matricule', 'n matricule', 'numero matricule', 'id eleve'] },
      { key: 'studentName', label: 'Élève : prénom et nom', hint: 'Utilisé si le matricule est absent.', names: ['eleve', 'nom complet', 'prenom et nom', 'prenom nom', 'nom et prenom', 'nom prenom', 'nom eleve'] },
      { key: 'firstName', label: 'Élève : prénom', names: ['prenom', 'prenoms'] },
      { key: 'lastName', label: 'Élève : nom', names: ['nom'] },
      { key: 'amount', label: 'Montant', required: true, names: ['montant', 'somme', 'montant paye', 'versement', 'paye', 'amount', 'montant verse'] },
      { key: 'paymentDate', label: 'Date du paiement', required: true, names: ['date', 'date paiement', 'date de paiement', 'date versement', 'paye le', 'date du paiement'] },
      { key: 'kind', label: 'Nature (inscription ou mensualité)', hint: 'Inscription, réinscription, mensualité, scolarité… Vide : selon le mois, sinon les plus anciennes factures.', names: ['nature', 'type', 'motif', 'objet', 'libelle', 'designation'] },
      { key: 'month', label: 'Mois payé', hint: 'Octobre, 10/2026, 2026-10…', names: ['mois', 'mois paye', 'periode', 'month'] },
      { key: 'method', label: 'Mode de paiement', hint: 'Espèces, Wave, Orange Money, virement, chèque.', names: ['mode', 'mode de paiement', 'moyen', 'moyen de paiement', 'paiement'] },
      { key: 'reference', label: 'Référence ou n° de reçu', names: ['reference', 'ref', 'n recu', 'recu', 'numero recu', 'transaction', 'id transaction'] },
    ],
  },
  grades: {
    label: 'Notes',
    description: 'Une ligne par note. L’élève est retrouvé par son matricule ou son nom ; la matière par son nom ou son code ; la classe est celle de l’élève cette année.',
    fields: [
      { key: 'matricule', label: 'Matricule de l’élève', names: ['matricule', 'n matricule', 'numero matricule', 'id eleve'] },
      { key: 'studentName', label: 'Élève : prénom et nom', names: ['eleve', 'nom complet', 'prenom et nom', 'prenom nom', 'nom et prenom', 'nom prenom'] },
      { key: 'firstName', label: 'Élève : prénom', names: ['prenom', 'prenoms'] },
      { key: 'lastName', label: 'Élève : nom', names: ['nom'] },
      { key: 'subject', label: 'Matière', required: true, names: ['matiere', 'discipline', 'subject', 'cours'] },
      { key: 'score', label: 'Note', required: true, names: ['note', 'notes', 'score', 'resultat', 'moyenne'] },
      { key: 'maxScore', label: 'Note sur (10, 20…)', names: ['sur', 'note sur', 'bareme', 'max'] },
      { key: 'term', label: 'Trimestre', required: true, names: ['trimestre', 'periode', 'term', 'semestre'] },
      { key: 'examType', label: 'Type (devoir, composition…)', names: ['type', 'evaluation', 'type evaluation', 'examen', 'epreuve'] },
      { key: 'date', label: 'Date', names: ['date', 'date evaluation', 'date devoir'] },
      { key: 'remarks', label: 'Appréciation', names: ['appreciation', 'observation', 'remarque', 'commentaire'] },
    ],
  },
  staff: {
    label: 'Personnel (comptes)',
    description: 'Une ligne par membre du personnel. Un compte est créé avec un mot de passe provisoire à changer à la première connexion ; la liste des mots de passe s’affiche une seule fois à la fin.',
    fields: [
      { key: 'lastName', label: 'Nom', required: true, names: ['nom', 'nom de famille', 'last name'] },
      { key: 'firstName', label: 'Prénom', required: true, names: ['prenom', 'prenoms', 'first name'] },
      { key: 'fullName', label: 'Prénom et nom ensemble', names: ['nom complet', 'prenom et nom', 'prenom nom', 'nom et prenom', 'nom prenom', 'agent', 'personnel'] },
      { key: 'role', label: 'Fonction ou rôle', required: true, hint: 'Enseignant, comptable, directeur, contrôleur de présence.', names: ['fonction', 'role', 'poste', 'emploi', 'qualite', 'statut'] },
      { key: 'phone', label: 'Téléphone', names: ['telephone', 'tel', 'contact', 'portable', 'mobile', 'numero'] },
      { key: 'email', label: 'E-mail', names: ['email', 'e mail', 'mail', 'courriel'] },
      { key: 'classroom', label: 'Classe (enseignant titulaire)', hint: 'Seulement si la classe n’a pas encore de titulaire.', names: ['classe', 'classe tenue', 'classe titulaire'] },
    ],
  },
};

/** Proposes, for each field, the column whose title matches best. */
export function suggestMapping(kind: ImportKind, headers: string[]) {
  const used = new Set<number>();
  const mapping: Record<string, number | null> = {};
  const columns = headers.map(header => plain(header));
  const fields = FIELDS[kind].fields.map(field => ({ key: field.key, wanted: [plain(field.label), ...field.names.map(plain)] }));
  // Exact titles first for every field, then close ones: "Téléphone parent" is the phone, never the parent's name.
  for (const field of fields) {
    const found = columns.findIndex((column, index) => !used.has(index) && field.wanted.includes(column));
    mapping[field.key] = found >= 0 ? found : null;
    if (found >= 0) used.add(found);
  }
  for (const field of fields) {
    if (mapping[field.key] !== null) continue;
    const found = columns.findIndex((column, index) => !used.has(index) && column.length > 2 && field.wanted.some(name => name.length > 3 && (column.startsWith(name + ' ') || column.endsWith(' ' + name))));
    if (found >= 0) { mapping[field.key] = found; used.add(found); }
  }
  return mapping;
}
