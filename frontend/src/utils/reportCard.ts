import { school } from '../config/school';
import { getLanguage, t } from '../i18n';
import { cleanFileName } from './financialPrint';

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const TERMS: Record<string, string> = { TRIMESTRE_1: '1er Trimestre', TRIMESTRE_2: 'Second term', TRIMESTRE_3: 'Third term' };

/**
 * One A4 page (`.sheet`, as htmlToPdf expects): letterhead, pupil, marks, average and rank, then the signatures
 * and the school's contacts kept at the foot of the page, with room to sign.
 */
export function reportCardHtml(card: any, autoPrint = true) {
  const year = card.academicYear?.name || school.year;
  const term = t(TERMS[card.term] || String(card.term || ''));
  const className = card.track === 'AR' && card.arabicClass?.name ? card.arabicClass.name : card.classroom?.name;
  const rows = (card.subjectBreakdown || []).map((line: any) => `<tr><td dir="auto">${escape(line.subjectName)}</td><td class="num">${escape(line.maxScore)}</td><td class="num">${escape(line.score)}</td><td>${escape(line.remarks || line.appreciation)}</td></tr>`).join('');
  const lang = getLanguage();
  return `<!doctype html><html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><title>${escape(t('Bulletin de notes'))} — ${escape(card.student?.firstName)} ${escape(card.student?.lastName)}</title><style>
@page{size:A4;margin:0}*{box-sizing:border-box}html,body{margin:0;background:#fff}
body{font:12px/1.45 Arial,sans-serif;color:#172c25;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.sheet{width:210mm;height:297mm;padding:14mm 15mm 12mm;display:flex;flex-direction:column;overflow:hidden;background:#fff}
header{display:flex;align-items:center;gap:18px;border-bottom:2px solid #167341;padding-bottom:10px}
header img{width:105px;height:100px;object-fit:contain}header h1{font-size:16px;text-transform:uppercase;margin:0 0 4px;color:#14532d}header p{font-size:11px;margin:2px 0}
.title{display:flex;justify-content:space-between;align-items:baseline;margin:14px 0 10px}
.title h2{margin:0;font-size:15px;letter-spacing:.04em;text-transform:uppercase;color:#14532d}.title span{font-size:12px;color:#475569}
.pupil{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;border:1px solid #d1ddd5;border-radius:6px;padding:8px 10px;margin-bottom:12px}
.pupil b{font-size:13px;text-transform:uppercase}
table{width:100%;border-collapse:collapse}th,td{padding:6px 8px;border:1px solid #d1ddd5;text-align:start}th{background:#ecfdf5}
.num{text-align:center;width:16%}tr.total th{background:#ecfdf5}
.results{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:12px}
.results div{border:1px solid #d1ddd5;border-radius:6px;padding:7px 9px}.results span{display:block;font-size:10px;color:#586a60;text-transform:uppercase}.results strong{font-size:14px}
.appreciation{margin-top:8px}
.foot{margin-top:auto}
.signatures{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;border-top:1px dashed #9ca3af;padding-top:8px}
.signatures div{height:30mm;font-weight:bold;color:#334155}.signatures div:nth-child(2){text-align:center}.signatures div:last-child{text-align:end}
footer{text-align:center;color:#64748b;font-size:10px;border-top:1px solid #e2e8f0;padding-top:6px}
${autoPrint ? '@media screen{body{background:#e2e8f0}.sheet{margin:10mm auto;box-shadow:0 2px 10px rgba(0,0,0,.15)}}' : ''}
</style></head><body><div class="sheet">
<header><img src="${escape(new URL(school.logo, window.location.origin).href)}" alt="${escape(school.name)}"><div><h1>${escape(school.name)}</h1><p>${escape(school.address)}</p><p>${escape(school.phones.join(' / '))}</p><p>${escape(school.email)} · ${escape(school.website)}</p></div></header>
<div class="title"><h2>${escape(t('Bulletin de notes'))} — ${escape(term)}</h2><span>${escape(t('Année scolaire'))} ${escape(year)}</span></div>
<div class="pupil"><b>${escape(card.student?.firstName)} ${escape(card.student?.lastName)}</b><span>${escape(t('Matricule'))} : ${escape(card.student?.matricule)} · ${escape(t('Class'))} : <span dir="auto">${escape(className)}</span></span></div>
<table><thead><tr><th>${escape(t('Subject'))}</th><th class="num">${escape(t('Barème'))}</th><th class="num">${escape(t('Note'))}</th><th>${escape(t('Appréciation'))}</th></tr></thead><tbody>${rows}<tr class="total"><th>${escape(t('OVERALL TOTAL'))}</th><th class="num">${escape(card.totalMaxScore)}</th><th class="num">${escape(card.totalScore)}</th><th></th></tr></tbody></table>
<div class="results"><div><span>${escape(t('Moyenne'))}</span><strong>${escape(card.overallAverage)} / 10</strong></div><div><span>${escape(t('Student Rank'))}</span><strong>${escape(card.rank ?? '—')}</strong></div><div><span>${escape(t('Class Average'))}</span><strong>${escape(card.classAverage ?? '—')} / 10</strong></div></div>
<p class="appreciation"><b>${escape(t('Appréciation'))} :</b> ${escape(card.appreciation)}</p>
<div class="foot"><div class="signatures"><div>${escape(t('Teacher'))}</div><div>${escape(t('Principal’s Approval'))}</div><div>${escape(t('Parent’s Signature'))}</div></div>
<footer>${escape(school.phones.join(' / '))} · ${escape(school.email)} · ${escape(school.website)}</footer></div>
</div>${autoPrint ? `<script>window.addEventListener('load',function(){window.focus();window.print()})</script>` : ''}</body></html>`;
}

export function printReportCard(card: any) {
  const w = window.open('', '_blank', 'width=900,height=850');
  if (!w) { window.alert(t('Allow pop-ups to print the receipt.')); return; }
  w.opener = null;
  w.document.open(); w.document.write(reportCardHtml(card)); w.document.close();
}

/** Downloads the report card as an A4 PDF, page for page as it prints. File: "Bulletin-Mamadou-Saliou-Diallo-TRIMESTRE-1.pdf". */
export async function downloadReportCardPdf(card: any) {
  const name = cleanFileName(`Bulletin ${card.student?.firstName || ''} ${card.student?.lastName || ''} ${card.term || ''}`) || 'bulletin';
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', left: '-10000px', top: '0', width: '210mm', height: '297mm', border: '0' });
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument!;
    doc.open(); doc.write(reportCardHtml(card, false)); doc.close();
    await Promise.all(Array.from(doc.images).map(image => image.complete ? Promise.resolve() : new Promise(done => { image.onload = image.onerror = () => done(null); })));
    await doc.fonts?.ready;
    const canvas = await html2canvas(doc.querySelector('.sheet') as HTMLElement, { scale: 2, backgroundColor: '#ffffff', useCORS: true, logging: false });
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297);
    pdf.save(`${name}.pdf`);
  } finally {
    frame.remove();
  }
}
