# Synthèse par classe et facturation mensuelle — version locale du 7 novembre 2026

## Lire les inscriptions

**Comptabilité → Synthèse des inscriptions** affiche en premier les effectifs et les montants par classe : élèves distincts, élèves ayant versé, élèves à jour, facturé, encaissé brut, remboursé, net et reste à payer. Un même élève n’est pas compté plusieurs fois parce qu’il a effectué plusieurs versements ou possède plusieurs factures d’inscription.

Une facture de 50 000 F avec 20 000 F versés reste partiellement payée avec un solde de 30 000 F. Les 20 000 F sont entièrement comptés dans les encaissements de la classe, sans répartition par rubrique. Un remboursement réduit le net ; il ne rétablit pas une dette.

Les filtres année scolaire, cycle, classe, journée continue et situation peuvent être combinés à une recherche par nom, prénom ou matricule. Cliquer sur une classe applique ce filtre et ouvre ses élèves. Chaque facture est accessible pour consultation et règlement. Les élèves sans facture restent distincts des factures impayées, sans estimation de dette ajoutée.

Les exports Excel/CSV et l’impression reprennent exactement le même périmètre et tous les résultats, pas seulement les lignes visibles à l’écran. La synthèse ne contient plus de ventilation ni d’avertissements liés à une estimation de répartition. Les fournitures, activités et mensualités facturées séparément ne sont pas intégrées aux inscriptions.

## Retrouver une facture

**Factures & Paiements** propose trois onglets : **Inscriptions**, **Mensualités**, **Fournitures et autres prestations**. Le classement repose sur `Invoice.type` et les catégories métier existantes, jamais sur une recherche dans le titre. Les achats de fournitures et le kimono restent inchangés et facturés séparément.

Année scolaire, classe, type, statut, mois facturé (mensualités) et recherche peuvent se combiner. Les cartes de totaux et la liste sont produites dans une même transaction de lecture et respectent les mêmes filtres. Les dates de paiement n’en changent pas le périmètre : le mois sélectionné est celui de la prestation facturée, pas celui du versement.

**Voir** ouvre la facture et ses versements. **Régler** ouvre le formulaire de paiement. Depuis la synthèse, le lien conserve l’année et cible l’élève ; **Afficher tous les élèves** retire ce ciblage.

## Mensualités et anciens dossiers

Le mois par défaut est le mois courant en **Africa/Dakar**, indépendant du fuseau du navigateur. Les factures et reçus affichent séparément le mois facturé et leurs dates de création/paiement.

Les anciennes factures n’avaient pas de champ de mois : elles restent accessibles via **Mois non renseigné**. **Vérifier les anciennes mensualités** fournit des propositions issues des anciens titres strictement reconnus et signale les doublons possibles. Ce diagnostic ne change rien. Une suggestion n’est pas une affectation automatique.

Les propositions sans doublon apparent et dont la période est comprise dans l’année peuvent être **confirmées en groupe par l’administrateur**, après saisie d’un motif et validation explicite de la vérification des pièces. Le serveur recontrôle toutes les propositions dans une transaction : une seule proposition devenue ambiguë annule tout le lot. Chaque mois confirmé est journalisé séparément.

L’**administrateur** peut aussi ouvrir **Voir → Renseigner le mois facturé**, vérifier les pièces et confirmer avec un motif. L’opération est auditée et ne modifie ni montant, ni référence, ni paiement. Une seconde mensualité active pour le même élève, année scolaire, type et mois est refusée. En cas de doublon historique, examiner les deux factures ; aucune facture payée n’est annulée ou supprimée automatiquement.

La génération par classe se fait en deux étapes : choix de l’année, classe, mois et échéance, puis **Vérifier avant génération** et **Confirmer la génération**. Le récapitulatif indique les montants individuels et les élèves ignorés : déjà facturés, non éligibles, mois inclus, anciens mois inconnus ou autre information à vérifier. Des mensualités historiques sans mois confirmé empêchent de refacturer à l’aveugle le même élève.

Les mensualités ordinaires restent à 15 000 F pour les classes concernées et celles en journée continue à 35 000 F ; les tarifs particuliers des autres programmes restent inchangés. L’éligibilité vérifie la date d’inscription, le statut d’inscription et la date de départ. Aucun prorata de départ en cours de mois n’est introduit : un élève présent une partie du mois reste éligible au tarif mensuel existant. Un mois antérieur à l’inscription ou entièrement postérieur au départ n’est pas facturé.

Juillet, et uniquement juillet, est inclus dans l’inscription de **toutes les classes** (maternelle, élémentaire, Daara/Hifz, internats), conformément à la confirmation du responsable du 27 novembre 2026. Les autres mois sont facturés normalement. Le mois correspond à juillet de l’année de fin de l’année scolaire. Une exception peut être confirmée par l’administrateur sur la facture d’inscription, avec un motif ; une valeur déjà enregistrée sur une facture reste prioritaire. Auparavant, seules les classes TPS à CE1 étaient couvertes et les autres classes étaient bloquées en « Mois inclus à confirmer ».

Une répétition ou deux générations simultanées ne créent pas de doublon. La règle est protégée par des verrous et par un index unique PostgreSQL limité aux mensualités actives dont le mois est connu. Une facture annulée demeure dans l’historique et ne bloque pas une nouvelle mensualité active. L’API générique de création refuse désormais les mensualités sans parcours de génération structuré.

## Tarifs confirmés, uniquement pour les nouvelles inscriptions

| Classes | Forfait ordinaire | Journée continue | Mensualité ordinaire / continue |
| --- | ---: | ---: | ---: |
| TPS, PS, MS, GS — maternelle | 46 000 F | 65 000 F | 15 000 F / 35 000 F |
| CI, CP, CE1 — appelés préscolaire par le client | 50 000 F | 65 000 F | 15 000 F / 35 000 F |

Les nouveaux prix remplacent uniquement les anciens tarifs standards reconnus de ces niveaux ; les tarifs de classe particuliers et les autres programmes ne sont pas assimilés à ces forfaits. Les classes, anciennes factures et paiements ne sont pas réécrits lors de la mise à jour.

Les nouvelles inscriptions conservent une version tarifaire dans leur référence de facturation. Les anciens dossiers conservent leur ancienne règle lors d’un changement d’option ; une modification de profil ne réapplique pas les nouveaux tarifs.

La composition communiquée reste informative : 45 500 F de lignes pour le forfait à 46 000 F et 49 500 F pour celui à 50 000 F. La rubrique correspondant aux **500 F manquants** reste à identifier. Aucune rubrique fictive n’est créée. Le prix du forfait est celui expressément confirmé, pas la somme d’une répartition inventée. Cocher l’option fournitures ne déclenche pas de nouvelle somme sur l’inscription ; les ventes à la carte restent des actions distinctes. Vérifier les articles déjà inclus avant toute vente.

## Migration et mise en production ultérieure

Cette version a été testée localement et validée par le responsable le 8 novembre 2026. La publication et le déploiement ont été autorisés après contrôle des mensualités déjà générées et sauvegarde vérifiée. Les périodes historiques restent à confirmer explicitement ; la migration ne les déduit pas automatiquement.

Avant toute publication : sauvegarde complète vérifiée et conservation des images de retour arrière. Ne pas restaurer une ancienne base par-dessus la production. Le contrôle préparatoire, compatible avec l’ancien schéma, est en lecture seule :

```bash
cd /opt/oumou-salamat/backend
node prisma/review-invoice-periods.cjs --output /chemin/prive/diagnostic-mensualites.json
```

Sur le VPS Docker, on peut lire le nouveau script depuis les sources et l’exécuter dans l’ancien conteneur avant publication :

```bash
cd /opt/oumou-salamat
sudo docker exec -i oumou_salamat_backend node - --output /tmp/diagnostic-mensualites.json < backend/prisma/review-invoice-periods.cjs
```

Copier ensuite le rapport dans un dossier privé sur le VPS avant de remplacer le conteneur ; ne pas le committer. Il ne modifie aucune ligne. Les propositions doivent être examinées, surtout lorsqu’un paiement est attaché à un doublon possible.

Le correctif `20261107-invoice-periods.sql` ajoute deux colonnes nullable : `billingMonth` et `includedTuitionMonth`, puis un index unique partiel pour les mensualités actives. Aucun mois historique n’est attribué par la migration. Le démarrage applique le correctif avant et après `prisma db push` pour couvrir une base existante comme une installation neuve, sans autoriser une perte de données.

Utiliser `sudo bash deploy/rollback-vps.sh` pour revenir aux images précédentes : ce script démarre directement l’ancien backend sans rejouer son ancien `prisma db push`. Les anciennes images peuvent ainsi ignorer les colonnes ajoutées. Conserver les colonnes et l’index ; ne pas supprimer les nouvelles écritures financières. Après retour à une ancienne version, suspendre la génération des mensualités depuis cet ancien code, qui ne connaît pas les nouvelles périodes structurées, jusqu’au redéploiement corrigé. La correction historique ne doit se faire qu’après vérification et validation explicite via le parcours réservé à l’administrateur.

## Diagnostic de production effectué en lecture seule

Le 7 novembre 2026, le contrôle préalable a trouvé 272 factures actives : 149 inscriptions et 123 mensualités. Les 123 mensualités possèdent un libellé strictement reconnu donnant un mois proposé ; aucun doublon potentiel n’a été détecté dans ce contrôle. Il s’agit d’un constat ponctuel, pas d’une confirmation automatique des pièces. Aucun changement de données ni déploiement n’a été effectué. Les périodes devront être validées explicitement après examen.

## Vérifications

Les tests couvrent les paiements partiels, plusieurs versements, les effectifs distincts, remboursements, annulations, achats séparés, filtres, exports, permissions, mois historiques confirmés sans modification des montants et reçus, génération répétée et simultanée, protection directe PostgreSQL, juillet inclus, dates d’inscription/départ, régénération après annulation, et absence de modification des tables sources par les lectures. Le correctif est également appliqué deux fois en test pour vérifier son caractère répétable et l’absence de dérive du schéma.

### Validation locale du 8 novembre 2026

- Compilation backend et frontend réussie ; 156 tests unitaires backend réussis.
- Tests d’intégration sur PostgreSQL isolé réussis : synthèse/export, mois historiques, génération concurrente, remboursements, fournitures, atomicité des inscriptions, contrôle financier, transfert de données, passage d’année, identité des parents et suppression administrateur.
- Correctif SQL appliqué deux fois sans changement des lignes existantes ni dérive du schéma ; 7 tests des outils de supervision et de retour arrière réussis.
- Tests frontend des périodes et des deux exemplaires imprimés réussis ; 5 tests PWA réussis.
- Contrôle Chrome desktop/mobile avec réponses API issues des fixtures d’intégration : affichage de la synthèse, absence de débordement horizontal global à 390 px, onglets financiers et filtre du mois réussis, sans erreur JavaScript. Ce contrôle avec API simulée ne remplace pas une recette complète avec connexion réelle.

Aucune publication ni modification de la production n’a été réalisée pendant cette validation.

### Préparation de publication du 8 novembre 2026

Le second contrôle en lecture seule confirme 272 factures actives, dont 123 mensualités, sans doublon potentiel détecté. Une sauvegarde complète des deux bases et des documents a été créée et vérifiée avant publication ; une empreinte privée des lignes existantes permet le contrôle après migration. Les mensualités historiques restent accessibles sous « Mois non renseigné », et empêchent de générer à nouveau des mois inconnus pour les mêmes élèves.

## Génération automatique des mensualités (27 novembre 2026)

- Le serveur génère les mensualités du mois **le 1er de chaque mois à partir de 6 h**
  (heure de Dakar), pour toutes les classes de l’année en cours, échéance le **10**.
  Si le serveur était arrêté le 1er, il rattrape la génération jusqu’au 5 du mois.
  Chaque mois n’est traité automatiquement qu’une seule fois.
- Seuls les élèves « À créer » sont facturés. Les dossiers à vérifier (ancienne
  mensualité sans mois confirmé, doublon, tarif à vérifier…) ne sont jamais
  facturés automatiquement. Les réductions et exonérations sont appliquées.
- Le bandeau de la page Factures indique la dernière génération : factures créées
  et dossiers à vérifier. Le détail par classe est dans le journal des actions
  (`TUITION_AUTO_COMPLETED`). Les factures portent l’auteur « Génération automatique ».
- La **génération manuelle** (bouton « Générer mensualités ») est désormais
  réservée à l’**administrateur** : rattrapage d’une classe après vérification
  des dossiers, ou élève inscrit après le 1er. Le récapitulatif reste consultable
  par le directeur et le comptable via l’API.
- Désactivation possible : variable d’environnement `TUITION_AUTO_GENERATION=false`
  sur le backend.
