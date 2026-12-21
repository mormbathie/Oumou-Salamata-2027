import { billingMonthLabel } from './billing';
import { school } from '../config/school';
import { getLanguage, locale, roleLabel, t } from '../i18n';
import { TWO_PAGE_CSS, cleanFileName, htmlToPdf, printScript } from './financialPrint';
import { marksHtml, schoolMarks, type SchoolMarks } from './schoolMarks';

export type GroupedLine = {
  amount: number; title: string; type?: string; billingMonth?: string | null; invoiceNumber?: string;
  student: { firstName?: string; lastName?: string; matricule?: string; classroom?: string | null };
};
export type GroupedDocument = {
  kind: 'receipt' | 'statement';
  reference: string; date: string | Date; academicYear?: string | null;
  payer?: { firstName?: string; lastName?: string; phone?: string } | null;
  paymentMethod?: string | null; paymentReference?: string | null; receivedBy?: string | null; receivedByRole?: string | null;
  lines: GroupedLine[]; total: number;
};

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const amount = (value: number) => escape(new Intl.NumberFormat(locale()).format(Number(value) || 0).replace(/[  ]/g, ' ') + ' FCFA');
const nextMonth = (month: string) => { const [y, m] = month.split('-').map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`; };
const pupilName = (line: GroupedLine) => `${line.student.firstName || ''} ${line.student.lastName || ''}`.trim();

/** Consecutive monthly tuition of one pupil becomes one line ("décembre 2026 → juin 2027, 7 mois"). */
export function compactLines(lines: GroupedLine[]) {
  const rows: { pupil: string; matricule: string; classroom: string; label: string; amount: number }[] = [];
  const byPupil = new Map<string, GroupedLine[]>();
  for (const line of lines) {
    const key = line.student.matricule || pupilName(line);
    byPupil.set(key, [...(byPupil.get(key) || []), line]);
  }
  for (const items of byPupil.values()) {
    const pupil = pupilName(items[0]), matricule = items[0].student.matricule || '', classroom = items[0].student.classroom || '';
    const monthly = items.filter(item => item.type === 'TUITION' && item.billingMonth).sort((a, b) => a.billingMonth!.localeCompare(b.billingMonth!));
    let run: GroupedLine[] = [];
    const flush = () => {
      if (!run.length) return;
      const first = run[0].billingMonth!, last = run[run.length - 1].billingMonth!;
      rows.push({ pupil, matricule, classroom, amount: run.reduce((sum, item) => sum + item.amount, 0),
        label: run.length === 1 ? t('Scolarité {0}', [billingMonthLabel(first)]) : t('Scolarité {0} → {1} ({2} mois)', [billingMonthLabel(first), billingMonthLabel(last), run.length]) });
      run = [];
    };
    for (const item of monthly) { if (run.length && nextMonth(run[run.length - 1].billingMonth!) !== item.billingMonth) flush(); run.push(item); }
    flush();
    for (const item of items.filter(item => !monthly.includes(item))) rows.push({ pupil, matricule, classroom, label: item.title, amount: item.amount });
  }
  return rows;
}

/** One A4 sheet, two detachable copies, with the school's own header: a family receipt or a family statement. */
export function groupedDocumentHtml(doc: GroupedDocument, autoPrint = true, marks: SchoolMarks | null = null) {
  const receipt = doc.kind === 'receipt';
  const title = receipt ? t('REÇU DE PAIEMENT GROUPÉ') : t('FACTURE FAMILLE');
  const rows = compactLines(doc.lines);
  const dense = rows.length > 8 ? ' dense' : '';
  const when = new Date(doc.date);
  const payer = doc.payer ? `${doc.payer.firstName || ''} ${doc.payer.lastName || ''}`.trim() : '';
  const methods: Record<string, string> = { CASH: t('Cash'), WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', BANK_TRANSFER: t('Bank transfer'), CHECK: t('Check') };
  const field = (label: string, value: unknown) => `<div class="field"><span>${escape(t(label))}</span><strong>${escape(value || '—')}</strong></div>`;
  const copy = (label: string) => `<article class="copy${dense}">
    <header><img src="${escape(new URL(school.logo, window.location.origin).href)}" alt="${escape(school.shortName)}"><div class="school"><h1>${escape(school.name)}</h1><p>${escape(school.address)}</p><p>${escape(school.phones.join(' / '))}</p><p>${escape(school.email)} · ${escape(school.website)}</p></div><span class="copy-label">${escape(t(label))}</span></header>
    <div class="heading"><h2>${escape(title)}</h2><span>${escape(t('Année scolaire'))} ${escape(doc.academicYear || school.year)}</span></div>
    <div class="metadata">${field(receipt ? 'Receipt number' : 'Référence', doc.reference)}${field(receipt ? 'Payment date' : 'Date d’émission', Number.isFinite(when.getTime()) ? when.toLocaleDateString(locale()) : '—')}${field('Parent / payer', `${payer}${doc.payer?.phone ? ` · ${doc.payer.phone}` : ''}`)}</div>
    <table><thead><tr><th>${escape(t('Student'))}</th><th>${escape(t('Class'))}</th><th>${escape(t('Description'))}</th><th class="num">${escape(t('Montant'))}</th></tr></thead><tbody>
      ${rows.map(row => `<tr><td>${escape(row.pupil)}${row.matricule ? `<small>${escape(row.matricule)}</small>` : ''}</td><td>${escape(row.classroom || '—')}</td><td>${escape(row.label)}</td><td class="num">${amount(row.amount)}</td></tr>`).join('')}
    </tbody><tfoot><tr><td colspan="3">${escape(t(receipt ? 'Amount received' : 'Total à payer'))}</td><td class="num">${amount(doc.total)}</td></tr></tfoot></table>
    ${receipt ? `<div class="metadata">${field('Payment method', methods[doc.paymentMethod || ''] || doc.paymentMethod)}${field('Référence', doc.paymentReference)}${field('Payment recorded by', `${doc.receivedBy || '—'}${doc.receivedByRole ? ` · ${roleLabel(doc.receivedByRole)}` : ''}`)}</div>` : ''}
    <section class="signatures"><div>${escape(t('Parent / payer signature'))}</div><div>${marksHtml(marks)}${escape(t('School office stamp and signature'))}</div></section>
    <footer>${escape(t(receipt ? 'Please keep this receipt as proof of payment.' : 'Cette facture ne constitue pas un reçu de paiement.'))}</footer>
  </article>`;
  return `<!doctype html><html lang="${getLanguage()}" dir="${getLanguage() === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escape(title)} · ${escape(doc.reference)}</title><style>
    @page{size:A4 portrait;margin:8mm}*{box-sizing:border-box}body{margin:0;color:#172c25;font:10px/1.35 Arial,Helvetica,sans-serif;background:#fff}
    .sheet{width:194mm;margin:auto;display:grid;grid-template-rows:136mm 9mm 136mm}.copy{height:136mm;overflow:hidden;padding:4mm 5mm;border:1px solid #b8c9c1;border-radius:3mm;display:flex;flex-direction:column;gap:1mm;break-inside:avoid;page-break-inside:avoid}
    header{display:flex;align-items:center;gap:3mm;border-bottom:1.5px solid #166534;padding-bottom:2mm}header img{width:18mm;height:18mm;object-fit:contain;flex-shrink:0}.school{flex:1}h1{font-size:12px;text-transform:uppercase;margin:0 0 1mm;color:#14532d}header p{margin:0;font-size:9px}.copy-label{max-width:28mm;padding:2mm;border:1px solid #166534;border-radius:1mm;font-size:9px;font-weight:bold;text-align:center;color:#14532d}
    .heading,.metadata{display:flex;justify-content:space-between;gap:4mm;align-items:start}.heading{align-items:center;padding:1mm 0}h2{font-size:13px;margin:0;color:#14532d}.heading>span{font-size:9px}.metadata>.field{flex:1}.field{display:flex;flex-direction:column;gap:.4mm;min-width:0}.field>span{font-size:9px;color:#52685d}.field strong{overflow-wrap:anywhere}
    table{width:100%;border-collapse:collapse}th,td{border-bottom:1px solid #d7e2dc;padding:1mm 1.5mm;text-align:start;vertical-align:top}th{font-size:8.5px;color:#52685d;text-transform:uppercase;background:#ecfdf5}td small{display:block;font-size:8px;color:#52685d}
    .num{text-align:end;white-space:nowrap}tfoot td{border-top:1.5px solid #166534;border-bottom:0;font-weight:bold;font-size:12px;color:#14532d}
    .dense{font-size:8.5px;gap:.5mm;padding:3mm 4mm}.dense header img{width:13mm;height:13mm}.dense h1{font-size:10px}.dense header p{font-size:8px}.dense th,.dense td{padding:.4mm 1mm}.dense tfoot td{font-size:10px}
    .signatures{margin-top:auto;display:grid;grid-template-columns:1fr 1fr;gap:8mm;min-height:11mm;font-size:9px;text-align:center}.signatures>div{border-top:1px solid #94aaa0;padding-top:1.5mm;position:relative}.marks{position:absolute;left:50%;bottom:5mm;width:40mm;height:20mm;transform:translateX(-50%)}.marks .stamp{position:absolute;left:2mm;top:0;width:20mm;height:20mm;object-fit:contain;opacity:.92}.marks .signature{position:absolute;right:0;bottom:0;width:22mm;height:10mm;object-fit:contain}footer{font-size:8px;color:#52685d;text-align:center}
    .cut{display:flex;align-items:center;justify-content:center;gap:3mm;color:#64748b;font-size:8px}.cut:before,.cut:after{content:'';flex:1;border-top:1px dashed #94a3b8}
    @media screen{body{background:#e8eeeb;padding:8mm}.sheet{background:#fff;box-shadow:0 2px 14px #bbc8c0}}
    @media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}.sheet{margin:0}}
    ${TWO_PAGE_CSS}
  </style></head><body><main class="sheet">${copy('Exemplaire parent')}<div class="cut">✂ ${escape(t('Découper suivant les pointillés'))}</div>${copy('Exemplaire comptabilité')}</main>${printScript(autoPrint)}</body></html>`;
}

export function printGroupedDocument(doc: GroupedDocument, opened: Window | null = null) {
  const w = opened || window.open('', '_blank', 'width=900,height=850');
  if (!w) { window.alert(t('Allow pop-ups to print the receipt.')); return; }
  w.opener = null;
  w.document.open(); w.document.write(groupedDocumentHtml(doc)); w.document.close();
}

/** File name: the pupil (or the family) followed by the reference. */
export async function downloadGroupedDocument(doc: GroupedDocument) {
  const pupils = [...new Set(doc.lines.map(pupilName))];
  const name = cleanFileName(pupils.length === 1 ? pupils[0] : `Famille ${doc.payer?.lastName || ''}`) || 'famille';
  // The electronic copy carries the director's stamp and signature; the printed one is stamped by hand.
  return htmlToPdf(groupedDocumentHtml(doc, false, await schoolMarks()), `${name}-${cleanFileName(doc.reference)}.pdf`);
}

/** The receipt returned by the server for a family, whole-year or grouped payment. */
export const receiptDocument = (receipt: any): GroupedDocument => ({
  kind: 'receipt', reference: receipt.reference, date: receipt.paymentDate, academicYear: receipt.academicYear, payer: receipt.payer,
  paymentMethod: receipt.paymentMethod, paymentReference: receipt.paymentReference, receivedBy: receipt.receivedBy, receivedByRole: receipt.receivedByRole,
  lines: receipt.lines, total: receipt.total,
});
