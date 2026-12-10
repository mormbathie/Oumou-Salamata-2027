import QRCode from 'qrcode';
import { t } from '../i18n';
import { receiptsApi } from '../services/api';
import { financialPdfName, financialPrintHtml, htmlToPdf, type ParentSeal } from './financialPrint';

/** QR code signed by the school, and the stamp and signature it uploaded: never a drawn stamp. */
async function sealFor(payment: any): Promise<ParentSeal> {
  const seal = await receiptsApi.seal(payment.id);
  const url = `${window.location.origin}${seal.path}`;
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 360, errorCorrectionLevel: 'M', color: { dark: '#14532d', light: '#ffffff' } });
  return { qr, url, stamp: seal.stamp, signature: seal.signature, signerName: seal.signerName, signerTitle: seal.signerTitle || 'La Direction' };
}

const failure = (error: any) => error?.response?.data?.message || t('Le reçu n’a pas pu être préparé. Réessayez dans un instant.');

/** The parent's receipt as a PDF: the parent's copy alone, with its QR code (and the school's stamp when uploaded). */
export async function downloadParentReceipt({ payment, invoice }: { payment: any; invoice: any }) {
  if (payment.cancelledAt || invoice.cancelledAt) { window.alert(t('Cette écriture est annulée. Elle ne peut plus servir de justificatif de paiement.')); return; }
  try { await htmlToPdf(financialPrintHtml(invoice, payment, undefined, false, await sealFor(payment)), financialPdfName(invoice, payment)); }
  catch (error) { window.alert(failure(error)); }
}
