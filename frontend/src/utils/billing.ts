import { locale, t } from '../i18n';
export function dakarMonth(date=new Date()) {
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Dakar',year:'numeric',month:'2-digit'}).formatToParts(date);
 return `${parts.find(p=>p.type==='year')!.value}-${parts.find(p=>p.type==='month')!.value}`;
}
export function billingMonthLabel(month?:string|null) {
 if(!month||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return t('Mois non renseigné');
 return new Intl.DateTimeFormat(locale(),{month:'long',year:'numeric',timeZone:'Africa/Dakar'}).format(new Date(month+'-15T12:00:00Z'));
}
export const billingReasons:Record<string,string>={CREATE:'À créer',ALREADY_INVOICED:'Déjà facturé',DUPLICATE_REVIEW:'Doublon à vérifier',INELIGIBLE:'Non éligible sur ce mois',UNKNOWN_BILLING_MONTH:'Ancienne mensualité sans mois confirmé',INCLUDED_IN_REGISTRATION:'Mois inclus dans l’inscription',UNKNOWN_INCLUDED_MONTH:'Mois inclus à confirmer',INVALID_TARIFF:'Tarif à vérifier',EXEMPT:'Exonéré (cas social / gratuité)'};
