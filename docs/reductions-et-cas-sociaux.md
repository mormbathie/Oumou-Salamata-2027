# Réductions et cas sociaux

Page **Comptabilité → Réductions et cas sociaux** (version du 27 novembre 2026).

## Qui peut faire quoi

| Rôle | Consulter | Accorder / retirer |
|---|---|---|
| Administrateur | Oui | Oui |
| Directeur | Oui | Oui |
| Comptable | Oui | Non |

Chaque décision (accord ou retrait) exige un motif d’au moins 10 caractères et
est inscrite au journal des actions avec son auteur.

## Accorder une réduction

1. Rechercher l’élève par nom ou matricule, puis le choisir.
2. Choisir la catégorie : *Cas social*, *Fratrie*, *Enfant du personnel* ou *Autre réduction*.
3. Pour l’**inscription** et pour les **mensualités**, choisir indépendamment :
   - *Aucune réduction* ;
   - *Pourcentage* (1 à 100 ; 100 % = gratuité) ;
   - *Montant fixe* en F CFA, retiré de la facture (de chaque mensualité pour les mensualités).
4. Facultatif : premier et dernier mois concernés pour les mensualités (vide = toute l’année).
5. Saisir le motif et enregistrer.

Un élève n’a qu’une réduction active par année scolaire. Pour la modifier :
la retirer, puis en enregistrer une nouvelle.

## Effet sur les factures

- **Mensualités** : la réduction s’applique aux mensualités générées *après*
  son enregistrement (page Factures → Générer mensualités). Le récapitulatif
  affiche la réduction de chaque élève et le total des réductions. Un élève
  exonéré à 100 % apparaît comme « Exonéré » : aucune facture n’est créée pour
  lui ce mois-là.
- **Inscription** : la facture d’inscription de l’année est réduite
  immédiatement, une seule fois. C’est refusé si le parent a déjà payé plus que
  le montant réduit (passer alors par un remboursement si nécessaire).
  Le pourcentage s’applique au total de la facture d’inscription (options
  comprises). Une option ajoutée ou retirée ensuite modifie la facture du prix
  de l’option, sans toucher à la réduction déjà accordée.
- Les mensualités **déjà émises** et les **paiements** ne sont jamais modifiés.
- Chaque facture réduite conserve le *tarif normal*, la *réduction accordée* et
  le *montant net* ; la facture imprimée affiche ces trois montants.

## Retirer une réduction

Le retrait (avec motif) est prospectif : les prochaines mensualités reviennent
au plein tarif. Les factures déjà émises, inscription comprise, gardent leur
réduction. La décision retirée reste visible dans le filtre « Réductions retirées ».

## Suivi

La page affiche le nombre de réductions et de cas sociaux actifs, ainsi que le
total des remises effectivement accordées sur les inscriptions et sur les
mensualités de l’année. La table « Réductions et cas sociaux » figure dans
l’export Excel/CSV, en consultation uniquement.

## Technique

- Table `StudentDiscount` et colonnes `Invoice.grossAmount`, `discountAmount`,
  `discountId` : patch additif `backend/prisma/patches/20261127-student-discounts.sql`.
- API : `GET /discounts`, `POST /discounts`, `POST /discounts/:id/revoke`.
- Test d’intégration : `backend/test/discounts.cjs`.
