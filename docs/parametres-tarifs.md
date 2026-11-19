# Paramètres des tarifs — Assakina School

L’administrateur et le directeur disposent du menu **Administration → Paramètres des tarifs**. Les deux rôles peuvent enregistrer les tarifs avec un motif et un historique d’auteur. Cette page affiche l’année scolaire courante et les montants actuellement applicables.

## Modifier les montants

1. Modifier les forfaits de référence si plusieurs classes suivent la même formule. Les cellules des classes correspondantes sont alors remplies avec ces montants.
2. Ajuster, si nécessaire, les tarifs propres à chaque classe : inscription, réinscription de référence, mensualité, inscription et mensualité en journée continue.
3. Régler les options : supplément Karaté à l’inscription, mensualité Karaté, kimono, cours du soir et les trois zones de transport. Comme dans le fonctionnement précédent, le prix de la zone de transport sert également de supplément à l’inscription.
4. Ajouter, renommer ou retirer les lignes informatives de chaque formule (30 maximum, noms distincts). La ligne **Badge** est proposée aux anciens paramètres sans modifier les prix enregistrés ; son montant initial de 0 F est à renseigner. Une ligne supprimée après enregistrement ne réapparaît pas automatiquement. Modifier les lignes informatives du forfait, si leur composition a changé. Leur total est affiché séparément du montant du forfait : aucune différence n’est inventée et aucun paiement n’est réparti automatiquement.
5. Régler les prix unitaires des articles de fournitures déjà créés et leur disponibilité. La création d’un nouvel article reste disponible dans **Fournitures scolaires**.
6. Indiquer un motif, puis cliquer sur **Enregistrer les tarifs**.

L’enregistrement est global : tarifs et prix des articles sont enregistrés dans une transaction. Si une autre personne a changé la version des tarifs ou les articles depuis leur chargement, l’enregistrement est refusé avec une invitation à recharger les montants. Recharger remplace les valeurs en cours de saisie par celles enregistrées.

## Où les nouveaux prix apparaissent

Les prochaines inscriptions, les simulations de frais, les mensualités à générer, le kimono et le Karaté utilisent les réglages enregistrés. Les formulaires d’options et la fiche **Renseignements et tarifs de l’école**, ainsi que son impression, reprennent aussi ces prix. Le tableau par classe indique les montants exacts ; les cartes de formule affichent une fourchette lorsque les classes ont des prix différents.

Le catalogue des fournitures conserve ses propres prix unitaires. Les ventes vérifient encore le prix du catalogue avant confirmation.

Les pages déjà ouvertes actualisent leur liste de tarifs à la reprise de la fenêtre et chaque minute. L’enregistrement dans la page de paramètres actualise immédiatement la session courante. Une prévisualisation de génération mensuelle doit être refaite si ses tarifs ont changé.

## Dossiers existants

Les factures, versements, remboursements et reçus déjà créés conservent leurs montants. Une nouvelle génération retrouve les anciennes factures plutôt que de leur appliquer un nouveau prix.

Les nouvelles factures d’inscription enregistrent leur référence tarifaire complète. Un changement ultérieur d’option sur cette facture utilise cette référence conservée, même si les prix de l’année ont évolué. Les anciennes factures sans cette référence conservent leur règle historique. Les colonnes tarifaires d’origine des classes sont conservées pour cette compatibilité.

Le tarif de réinscription est un montant de référence configurable et consultable. Le passage d’année existant n’émet pas automatiquement de facture de réinscription : cette fonctionnalité n’introduit aucune émission automatique supplémentaire.

Lors de la préparation d’une nouvelle année, les paramètres de l’année courante sont copiés vers les nouvelles classes et restent modifiables indépendamment pour cette année.

## Installation et vérification

Le correctif `20261118-fee-settings.sql` crée uniquement la table de paramètres par année. Il ne réécrit aucune donnée financière. La sauvegarde habituelle PostgreSQL inclut cette table. Le démarrage existant applique le correctif avant et après la synchronisation Prisma.

Le retour aux anciennes images doit utiliser `deploy/rollback-vps.sh`, qui conserve les ajouts de schéma et ne rejoue pas l’ancien `db push`. Les anciens montants financiers restent disponibles ; les anciennes images ne connaissent pas les nouveaux réglages et leur nouvelle facturation doit être suspendue jusqu’au rétablissement de la version corrigée.

Le test d’intégration `backend/test/fee-settings.cjs` contrôle les permissions, prix invalides, sauvegardes concurrentes, conflits de catalogue, calculs d’inscription et de journée continue, mensualités, prix d’activités, références tarifaires conservées et immutabilité des factures et paiements existants. Exécuter uniquement avec une base locale dédiée contenant `_test` dans son nom.

Cette évolution a été validée localement. Sa publication sur main et le déploiement automatique ont été autorisés le 18 novembre 2026, après les tests de calcul, de conservation des factures et de concurrence.
