# Bilan du mois et salaires — version du 11 décembre 2026

Chaque mois, la direction faisait à la main dans Excel le « BILAN » du mois : ce que chaque classe a versé, mensualités et journée continue à part, moins les salaires et le loyer, puis le restant de chaque petite caisse (karaté, transport, cours du soir, hifz). **Comptabilité → Bilan du mois** fait ce calcul à partir de ce que l’application enregistre déjà. Il n’y a rien à ressaisir.

Accès : administrateur, directeur et comptable. La clôture d’un mois est réservée à l’administrateur et au directeur ; seul l’administrateur peut rouvrir un mois clôturé.

## Les caisses

| Caisse | Recettes | Ce qu’elle paie (exemples) |
|---|---|---|
| Mensualités | mensualités ordinaires des classes | enseignants, loyer, dépenses sans caisse précisée |
| Journée continue | part journée continue des mensualités | cuisinières, surveillantes |
| Inscriptions | factures d’inscription | — |
| Hifz (daara) | mensualités des classes daara | oustaz du hifz |
| Karaté | mensualités de karaté et kimonos | professeur de karaté |
| Transport | mensualités du transport | chauffeur, carburant |
| Cours du soir | mensualités du cours du soir | professeur |
| Fournitures | ventes de fournitures | achats de fournitures |
| Autres | toute autre recette | — |

**La part journée continue.** Un élève en journée continue paie une mensualité plus élevée (35 000 F). La part qui correspond à la mensualité ordinaire de sa classe (12 500 F en CP) va à la caisse Mensualités ; le reste (22 500 F) va à la caisse Journée continue, exactement comme les colonnes « MENS » et « DEP JC » du fichier Excel. Un versement partiel règle d’abord la mensualité ordinaire.

**Les dépenses.** Une dépense du cahier de caisse va dans la caisse de sa catégorie, réglée dans **Catégories et champs** (par exemple « Transport et carburant » → Transport). Une opération peut aussi choisir sa caisse au moment de la saisie. Sans précision, une dépense sort de la caisse Mensualités et une entrée va dans « Autres ».

## Le bilan d’un mois

- **Encaissements par classe** : l’argent reçu ce mois-ci, avec la mensualité, la journée continue, les retards (« P TARD » : paiement d’un mois passé), le nombre d’élèves à jour et ce qui reste à encaisser pour le mois.
- **Caisses** : pour chaque caisse, les recettes des familles, les autres entrées, les salaires du mois, les autres dépenses et le restant.
- **Salaires du mois** : le salaire **dû** compte dans le bilan même s’il n’est pas encore entièrement versé. Ce qui a déjà été versé est indiqué à côté.
- **Cumul** : le restant des mois précédents de l’année scolaire, plus celui du mois, donne le restant cumulé.
- **Excel** : le bilan, les salaires et le détail des recettes et dépenses, à la manière du fichier de la direction.
- **Clôture** : les chiffres du mois sont conservés tels quels. Si une opération change ensuite, le bilan affiche le restant à la clôture et le restant d’aujourd’hui.

## Acomptes de juin (AVJ)

À partir de janvier, certaines familles avancent une partie de la mensualité de juin. L’onglet **Acomptes de juin (AVJ)** les encaisse : la mensualité de juin est préparée à l’avance (même montant et mêmes réductions que la facturation automatique du 1er) et l’acompte y est enregistré avec son reçu. Le 1er juin, cette mensualité n’est pas facturée une deuxième fois ; il ne reste que le solde.

Dans le bilan, un acompte apparaît dans la colonne « Avances (AVJ) » du mois où il est reçu, sans entrer dans le restant de ce mois. Il compte dans le bilan de juin (colonne « Acomptes reçus avant »).

## Suivi par classe

L’onglet **Suivi par classe** reprend les feuilles de classe du fichier : une ligne par élève, une colonne par mois, avec Payé, Partiel, Impayé, Inclus dans l’inscription, Exonéré ou Arrêt. « P. tard » signale un paiement fait après le mois concerné, « Avance » un paiement fait avant. Le même tableau existe pour le karaté, le transport et le cours du soir.

## Transport et cours du soir

**Activités → Transport : paiements mensuels** et **Cours du soir : paiements mensuels** facturent une mensualité par élève et par mois, comme le karaté. Le transport prend le prix de la zone inscrite dans le dossier de l’élève (tarifs des options). Seuls les élèves qui ont l’option dans leur dossier apparaissent.

## Salaires

**Comptabilité → Salaires** liste tout le personnel payé par l’école, avec ou sans compte dans l’application : chauffeur, cuisinières, professeur de karaté…

- Chaque employé a une **caisse** qui paie son salaire, un premier mois payé et, s’il part, un dernier mois payé.
- Une **augmentation** est un nouveau salaire à partir d’un mois ; les mois précédents gardent l’ancien.
- **Payer** enregistre un versement, total ou partiel, et écrit en même temps la ligne « Salaires et primes » du cahier de caisse. Verser plus que le salaire dû (prime, rappel) demande une note.
- Une erreur s’annule avec un motif, et la ligne du cahier de caisse est annulée avec elle. Cette ligne ne peut pas être modifiée ni annulée directement depuis le cahier de caisse.

### Importer la liste du personnel et créer les comptes

**Importer une liste** accepte un fichier Excel ou CSV avec une colonne « Prénoms Noms » (ou « Prénom » et « Nom ») et une colonne « Téléphone » ; « Fonction », « Salaire » et « Caisse » sont facultatives. Le fichier Excel de la direction s’envoie tel quel : sa feuille « LISTE TELEPHONIQUE » est lue. Un aperçu montre chaque ligne avant la création ; une personne déjà présente (même numéro ou même nom) n’est pas ajoutée deux fois. Un métier écrit après le nom (« MOUHAMED NDIAYE CHAUFFEUR ») devient la fonction, et le chauffeur est rattaché à la caisse Transport. Les autres arrivent avec la fonction « Personnel » et la caisse Mensualités, à corriger ensuite, avec leur salaire.

Un employé sans salaire n’apparaît pas dans la paie tant que son salaire n’est pas saisi (bouton « Nouveau salaire »).

La colonne **Compte** indique si un compte de l’application utilise le numéro de la personne. Pour qu’elle se connecte avec son numéro, créer son compte dans **Utilisateurs** avec ce même numéro de téléphone : le personnel se connecte avec le numéro enregistré sur son compte.
