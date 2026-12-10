import { billingMonthLabel } from './billing';
import { school } from '../config/school';
import { getLanguage, locale, roleLabel, statusLabel, t } from '../i18n';

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const amount = (value: number) => escape(new Intl.NumberFormat(locale()).format(Number(value) || 0) + ' FCFA');
const date = (value?: string | Date) => value && Number.isFinite(new Date(value).getTime()) ? new Date(value).toLocaleDateString(locale()) : '—';
const field = (label: string, value: unknown) => `<div class="field"><span>${escape(t(label))}</span><strong>${escape(value || '—')}</strong></div>`;

/** When a copy is too full for half a page, each copy gets its own page at a readable size instead of being cut. */
export const TWO_PAGE_CSS = `.two-pages .sheet{height:auto;overflow:visible;display:block}.two-pages .copy{height:auto;min-height:272mm;overflow:visible;font-size:11px;gap:1.5mm;padding:5mm 6mm;break-after:page;page-break-after:always}.two-pages .copy:last-of-type{break-after:auto;page-break-after:auto}.two-pages .cut{display:none}@media screen{.two-pages .copy{margin-bottom:8mm;background:#fff}}`;
export const FIT_SCRIPT = `function schoolFit(){var over=[].some.call(document.querySelectorAll('.copy'),function(c){return c.scrollHeight>c.clientHeight+1});if(over)document.body.classList.add('two-pages');return over}`;
export const printScript = (autoPrint: boolean) => `<script>${FIT_SCRIPT}${autoPrint ? `;window.addEventListener('load',function(){schoolFit();window.focus();window.print()})` : `;window.addEventListener('load',schoolFit)`}</script>`;
/** Same check from the page that builds the PDF. */
export function fitCopies(doc: Document) {
  if (doc.body.classList.contains('two-pages')) return true;
  const over = Array.from(doc.querySelectorAll<HTMLElement>('.copy')).some(copy => copy.scrollHeight > copy.clientHeight + 1);
  if (over) doc.body.classList.add('two-pages');
  return over;
}

/** What makes the parent's copy: QR code to check it online, and the stamp and signature the school uploaded (if any). */
export type ParentSeal = { qr: string; url: string; stamp: string | null; signature: string | null; signerName: string; signerTitle: string };

// Shared A4 layout: identical financial information on both detachable copies (the parent's copy alone when sealed).
export function financialPrintHtml(invoice: any, payment?: any, refund?: any, autoPrint = true, seal?: ParentSeal) {
  const student = invoice.student || {}, parent = student.parent || {};
  const title = refund ? t('Justificatif de remboursement') : payment ? t('SCHOOL PAYMENT RECEIPT') : t('Invoice');
  const number = refund?.refundNumber || payment?.paymentNumber || invoice.invoiceNumber;
  const methods: Record<string, string> = { CASH: t('Cash'), WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', BANK_TRANSFER: t('Bank transfer'), CHECK: t('Check') };
  const classroom = student.enrollments?.find((enrollment: any) => enrollment.academicYearId === invoice.academicYearId)?.classroom?.name || student.enrollments?.[0]?.classroom?.name || '—';
  let supplyLines:any[]=[];
  try { const parsed=JSON.parse(invoice.supplyLines||'[]');if(Array.isArray(parsed))supplyLines=parsed.slice(0,10); } catch { /* Legacy invoices have no item snapshot. */ }
  const itemTable=supplyLines.length?`<table class="items"><thead><tr><th>${escape(t('Article'))}</th><th>${escape(t('Quantité'))}</th><th>${escape(t('Prix unitaire'))}</th><th>${escape(t('Total'))}</th></tr></thead><tbody>${supplyLines.map(l=>`<tr><td>${escape(l.name)}</td><td>${escape(l.quantity)}</td><td>${amount(l.unitPrice)}</td><td>${amount(l.total)}</td></tr>`).join('')}</tbody></table>`:'';
  const cancelled = !!invoice.cancelledAt;
  const copy = (label: string) => `<article class="copy${supplyLines.length?' supplies':''}">
    <header><img src="${escape(new URL(school.logo, window.location.origin).href)}" alt="${escape(school.shortName)}"><div class="school"><h1>${escape(school.name)}</h1><p>${escape(school.address)}</p><p>${escape(school.phones.join(' / '))}</p><p>${escape(school.email)} · ${escape(school.website)}</p></div><span class="copy-label">${escape(t(label))}</span></header>
    <div class="heading"><h2>${escape(title)}</h2><span>${escape(t('Année scolaire'))} ${escape(invoice.academicYear?.name || school.year)}</span></div>
    <div class="metadata">${field(refund ? 'Référence du remboursement' : payment ? 'Receipt number' : 'Invoice number', number)}${field(refund ? 'Date du remboursement' : payment ? 'Payment date' : 'Date d’émission', date(refund?.refundedOn || payment?.paymentDate || invoice.createdAt))}</div>
    <section class="identity"><div>${field('Student', `${student.firstName || ''} ${student.lastName || ''}`)}${field('Student ID', student.matricule)}${field('Class', classroom)}</div><div>${field('Parent / payer', `${parent.firstName || ''} ${parent.lastName || ''}`.trim())}${field('Phone', parent.phone)}${field(payment ? 'Invoice number' : 'Due date', payment ? invoice.invoiceNumber : date(invoice.dueDate))}</div></section>
    <section class="purpose"><span>${escape(t('Description'))}</span><strong>${escape(refund ? (refund.reason.length > 200 ? refund.reason.slice(0, 197) + '…' : refund.reason) : invoice.title || '—')}</strong></section>
    ${invoice.type==='TUITION'?`<div class="metadata">${field('Mois facturé',billingMonthLabel(invoice.billingMonth))}</div>`:''}
    ${itemTable}
    ${payment ? `<div class="metadata">${field('Payment method', methods[refund?.paymentMethod || payment.paymentMethod] || payment.paymentMethod)}${field(refund ? 'Reçu initial' : 'Référence', refund ? payment.paymentNumber : payment.reference)}</div><div class="received"><span>${escape(t(refund ? 'Montant remboursé' : 'Amount received'))}</span><strong>${amount(refund?.amount || payment.amount)}</strong></div>` : ''}
    ${refund ? `<p>${escape(t('Bénéficiaire'))} : <strong>${escape(refund.recipient)}</strong> · ${escape(t(refund.mode === 'ALREADY_PAID_REGULARIZATION' ? 'Déjà effectué — régularisation' : 'Remboursement remis et enregistré'))}</p><p>${escape(t('Les montants de facture ci-dessous sont historiques. Le remboursement ne crée pas une nouvelle dette.'))}</p>` : ''}${invoice.discountAmount > 0 ? `<p>${escape(t('Tarif normal'))} : <strong>${amount(invoice.grossAmount)}</strong> · ${escape(t('Réduction accordée'))} : <strong>−${amount(invoice.discountAmount)}</strong></p>` : ''}<section class="totals"><div><span>${escape(t('Invoice amount'))}</span><strong>${amount(invoice.amount)}</strong></div><div><span>${escape(t('Total paid'))}</span><strong>${amount(invoice.paidAmount)}</strong></div><div class="balance"><span>${escape(t('Balance due'))}</span><strong>${amount(invoice.balance)}</strong></div></section>
    <div class="status"><span>${escape(t('Invoice status'))} : <strong>${escape(cancelled ? t('Annulée') : statusLabel(invoice.status))}</strong></span><span>${escape(t(refund ? 'Remboursement enregistré par' : payment ? 'Payment recorded by' : 'Created by'))} : <strong>${escape((refund ? refund.actorName : payment ? payment.receivedBy : invoice.createdByName) || '—')}</strong>${(refund ? refund.actorRole : payment ? payment.receivedByRole : invoice.createdByRole) ? ' · ' + escape(roleLabel(refund ? refund.actorRole : payment ? payment.receivedByRole : invoice.createdByRole)) : ''}</span></div>
    ${seal ? `<section class="seal"><div class="qr"><img src="${escape(seal.qr)}" alt="QR code"><span><strong>${escape(t('Vérifier ce reçu'))}</strong>${escape(t('Scannez le QR code : la page de l’école confirme le paiement.'))}<small>${escape(seal.url.replace(/^https?:\/\//, '').replace(/^(.{34}).+$/, '$1…'))}</small></span></div><div class="sign">${seal.stamp || seal.signature ? `<div class="marks">${seal.stamp ? `<img class="stamp" src="${escape(seal.stamp)}" alt="${escape(t('Cachet de l’école'))}">` : ''}${seal.signature ? `<img class="signature" src="${escape(seal.signature)}" alt="${escape(t('Signature'))}">` : ''}</div>` : ''}<strong>${escape(seal.signerTitle)}</strong>${seal.signerName ? `<span>${escape(seal.signerName)}</span>` : ''}</div></section>
    <footer>${escape(t(seal.stamp ? 'Reçu délivré par l’application de l’école, avec son cachet. Son authenticité se vérifie avec le QR code.' : 'Reçu délivré par l’application de l’école. Son authenticité se vérifie avec le QR code.'))}</footer>`
    : `<section class="signatures"><div>${escape(t('Parent / payer signature'))}</div><div>${escape(t('School office stamp and signature'))}</div></section>
    <footer>${escape(t(payment ? 'Please keep this receipt as proof of payment.' : 'Cette facture ne constitue pas un reçu de paiement.'))}</footer>`}
  </article>`;
  return `<!doctype html><html lang="${getLanguage()}" dir="${getLanguage() === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escape(title)} · ${escape(number)}</title><style>
    @page{size:A4 portrait;margin:8mm}*{box-sizing:border-box}body{margin:0;color:#172c25;font:10px/1.35 Arial,Helvetica,sans-serif;background:#fff}
    .sheet{width:194mm;margin:auto;display:grid;grid-template-rows:136mm 9mm 136mm}.copy{height:136mm;overflow:hidden;padding:4mm 5mm;border:1px solid #b8c9c1;border-radius:3mm;display:flex;flex-direction:column;gap:.8mm;break-inside:avoid;page-break-inside:avoid}
    header{display:flex;align-items:center;gap:3mm;border-bottom:1.5px solid #166534;padding-bottom:2mm}header img{width:18mm;height:18mm;object-fit:contain;flex-shrink:0}.school{flex:1}h1{font-size:12px;text-transform:uppercase;margin:0 0 1mm;color:#14532d}header p{margin:0;font-size:9px}.copy-label{max-width:28mm;padding:2mm;border:1px solid #166534;border-radius:1mm;font-size:9px;font-weight:bold;text-align:center;color:#14532d}
    .heading,.metadata{display:flex;justify-content:space-between;gap:4mm;align-items:start}.heading{align-items:center;padding:1mm 0}h2{font-size:13px;margin:0;color:#14532d}.heading>span{font-size:9px}.metadata>.field{flex:1}.metadata>.field:last-child{text-align:end}.field{display:flex;flex-direction:column;gap:.4mm;min-width:0}.field>span,.purpose>span,.totals span{font-size:9px;color:#52685d}.field strong{overflow-wrap:anywhere}
    .identity{display:grid;grid-template-columns:1fr 1fr;gap:5mm;padding:1.5mm 3mm;border:1px solid #d7e2dc;border-radius:1.5mm}.identity>div{display:grid;gap:1mm}.purpose{display:flex;flex-direction:column;border-bottom:1px solid #d7e2dc;padding:1mm 0 2mm;overflow-wrap:anywhere}
    .items{width:100%;border-collapse:collapse;font-size:8px;line-height:1.1}.items th,.items td{border-bottom:1px solid #d7e2dc;padding:.4mm 1mm;text-align:start}.items td:first-child{width:54%;overflow-wrap:anywhere}.items th{background:#ecfdf5}.supplies{font-size:9px;gap:.4mm;padding:2mm 4mm}.supplies .identity{padding:1mm 2mm}.supplies .identity>div{gap:.4mm}.supplies .signatures{padding-top:1mm;min-height:8mm}.supplies .received{padding:1mm 3mm}.supplies .received strong{font-size:13px}.supplies header img{width:14mm;height:14mm}.supplies header h1{font-size:10px}.supplies header p{font-size:8px}.supplies .identity .field{flex-direction:row;justify-content:space-between;gap:2mm}.supplies .identity .field strong{text-align:end;max-width:70%}.supplies .purpose{padding:.5mm 0 1mm}.supplies .totals>div{padding:1mm;gap:.3mm}.supplies .totals strong{font-size:10px}.supplies .items th,.supplies .items td{padding:.25mm 1mm}
    .received{display:flex;justify-content:space-between;align-items:center;border:1.5px solid #166534;border-radius:1.5mm;padding:2mm 3mm;color:#14532d}.received strong{font-size:15px}.totals{display:grid;grid-template-columns:repeat(3,1fr);border:1px solid #b8c9c1;border-radius:1.5mm}.totals>div{padding:1.5mm;display:flex;flex-direction:column;gap:1mm}.totals>div+div{border-inline-start:1px solid #b8c9c1}.totals strong{font-size:12px}.balance strong{color:#14532d}
    .status{display:flex;justify-content:space-between;gap:4mm;font-size:9px;overflow-wrap:anywhere}.status>span{flex:1}.signatures{margin-top:auto;display:grid;grid-template-columns:1fr 1fr;gap:8mm;min-height:12mm;font-size:9px;text-align:center}.signatures>div{border-top:1px solid #94aaa0;padding-top:1.5mm}footer{font-size:8px;color:#52685d;text-align:center}.cut{display:flex;align-items:center;justify-content:center;gap:3mm;color:#64748b;font-size:8px}.cut:before,.cut:after{content:'';flex:1;border-top:1px dashed #94a3b8}
    @media screen{body{background:#e8eeeb;padding:8mm}.sheet{background:#fff;box-shadow:0 2px 14px #bbc8c0}}
    @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}.sheet{margin:0}}
    .refund-print .sheet{grid-template-rows:135mm 9mm 135mm}.refund-print .copy{height:135mm;gap:.5mm;font-size:9.5px;line-height:1.2}.refund-print .copy>p{margin:0;overflow-wrap:anywhere}.refund-print .signatures{min-height:10mm}.refund-print .purpose{padding:.5mm 0 1mm}.refund-print .identity>div{gap:.5mm}.refund-print .heading h2{font-size:12px}
    ${TWO_PAGE_CSS}
    .parent-receipt .sheet{height:auto;display:block}.parent-receipt .copy{height:auto;min-height:0;padding:7mm 8mm;font-size:11.5px;gap:2.2mm}.parent-receipt .received strong{font-size:16px}.parent-receipt .totals strong{font-size:12.5px}
    .seal{margin-top:4mm;display:flex;justify-content:space-between;align-items:flex-end;gap:6mm}.seal .qr{display:flex;align-items:center;gap:3mm;font-size:9.5px;color:#52685d;max-width:95mm}.seal .qr img{width:30mm;height:30mm;flex-shrink:0}.seal .qr strong{display:block;color:#14532d;font-size:11px}.seal .qr small{display:block;margin-top:1mm;font-size:8px;overflow-wrap:anywhere}
    .seal .sign{display:flex;flex-direction:column;align-items:center;text-align:center;font-size:10px}.marks{position:relative;width:58mm;height:32mm}.marks .stamp{position:absolute;left:2mm;top:0;width:32mm;height:32mm;object-fit:contain;opacity:.92}.marks .signature{position:absolute;right:0;bottom:0;width:38mm;height:18mm;object-fit:contain}
  </style></head><body class="${refund ? 'refund-print' : ''}${seal ? ' parent-receipt' : ''}"><main class="sheet">${seal ? copy('Exemplaire parent') : `${copy('Exemplaire parent')}<div class="cut">✂ ${escape(t('Découper suivant les pointillés'))}</div>${copy('Exemplaire comptabilité')}`}</main>${printScript(autoPrint)}</body></html>`;
}

export async function printFinancialDocument(invoice: any, payment?: any) {
  const w = window.open('', '_blank', 'width=900,height=850');
  if (!w) { window.alert(t('Allow pop-ups to print the receipt.')); return; }
  w.opener = null;
  let html = financialPrintHtml(invoice, payment);
  if (invoice.category === 'SUPPLIES') {
    // Embed the public logo before writing the popup: printing does not race a second image request.
    try {
      const response = await fetch(school.logo);
      if (!response.ok) throw new Error('Logo unavailable');
      const blob = await response.blob();
      const logo = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
      html = html.replaceAll(escape(new URL(school.logo, window.location.origin).href), logo);
    } catch { /* Keep the public image URL if embedding is unavailable. */ }
  }
  if (w.closed) return;
  w.document.open(); w.document.write(html); w.document.close();
}

export function printRefundReceipt(refund: any) {
  const w = window.open('', '_blank', 'width=900,height=850');
  if (!w) { window.alert(t('Allow pop-ups to print the receipt.')); return; }
  w.opener = null;
  w.document.open(); w.document.write(financialPrintHtml(refund.payment.invoice, refund.payment, refund)); w.document.close();
}

/** File name: pupil's name followed by the receipt, refund or invoice number, e.g. "Awa-Diop-REC-2026-0012.pdf". */
export const cleanFileName = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
export function financialPdfName(invoice: any, payment?: any, refund?: any) {
  const student = invoice.student || {};
  const name = cleanFileName(`${student.firstName || ''} ${student.lastName || ''}`) || 'eleve';
  return `${name}-${cleanFileName(String(refund?.refundNumber || payment?.paymentNumber || invoice.invoiceNumber || 'document'))}.pdf`;
}

/** Renders a printable page (with a `.sheet` element) to an A4 PDF: one page, or one page per copy when it is too full. */
export async function htmlToPdf(html: string, fileName: string) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: '210mm', height: '297mm', border: '0' });
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument!;
    doc.open(); doc.write(html); doc.close();
    doc.body.style.padding = '0'; doc.body.style.background = '#fff';
    await Promise.all(Array.from(doc.images).map(image => image.complete ? Promise.resolve() : new Promise(done => { image.onload = image.onerror = () => done(null); })));
    const sheet = doc.querySelector('.sheet') as HTMLElement;
    sheet.style.boxShadow = 'none';
    const parts = fitCopies(doc) ? Array.from(doc.querySelectorAll<HTMLElement>('.copy')) : [sheet];
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    for (const [index, part] of parts.entries()) {
      const canvas = await html2canvas(part, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
      if (index) pdf.addPage();
      const ratio = Math.min(194 / canvas.width, 281 / canvas.height);
      const width = canvas.width * ratio, height = canvas.height * ratio;
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', (210 - width) / 2, 8, width, height);
    }
    pdf.save(fileName);
  } finally {
    frame.remove();
  }
}

/** Downloads the invoice, receipt or refund slip (both copies) as an A4 PDF. */
export function downloadFinancialPdf(invoice: any, payment?: any, refund?: any) {
  return htmlToPdf(financialPrintHtml(invoice, payment, refund, false), financialPdfName(invoice, payment, refund));
}
